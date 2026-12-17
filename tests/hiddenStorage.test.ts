// The vault in Google Drive's hidden app data folder (docs/HIDDEN_STORAGE.md): the HTTP client's
// requests, finding and creating the vault, permanent deletes, clearing stored Drive ids, the
// guard against stale ids, and parallel transfers with a shared backoff.
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { VaultSession } from '../src/core/session'
import { importMasterKey } from '../src/crypto/container'
import { randomBytes } from '../src/crypto/bytes'
import { FakeDrive } from '../src/drive/fake'
import { HiddenOnlyDrive, UnknownDriveIdError } from '../src/drive/guard'
import { HttpDrive } from '../src/drive/http'
import { DRIVE_SCOPE, FOLDER_MIME, type DriveClient } from '../src/drive/types'
import { createVaultFolder, findVaultFolder, type VaultLocation } from '../src/drive/vaultFolder'
import { newEntry, type Entry } from '../src/model/entry'
import { clearStoredDriveIds, KV, VaultDB } from '../src/storage/db'
import { SyncEngine } from '../src/sync/sync'
import { UploadQueue } from '../src/sync/uploads'

// ---------------------------------------------------------------- HTTP client (mocked fetch)

interface Sent {
  url: URL
  method: string
  body: string | null
  headers: Record<string, string>
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

const rawFile = (id: string, name = id) => ({
  id,
  name,
  mimeType: 'application/octet-stream',
  size: '3',
  md5Checksum: 'abc',
  modifiedTime: '2026-12-17T00:00:00.000Z',
})

function mockFetch(answer: (req: Sent) => Response | Promise<Response>) {
  const sent: Sent[] = []
  vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
    const body =
      init.body == null
        ? null
        : typeof init.body === 'string'
          ? init.body
          : await new Response(init.body as Blob).text()
    const req: Sent = {
      url: new URL(input),
      method: (init.method ?? 'GET').toUpperCase(),
      body,
      headers: (init.headers ?? {}) as Record<string, string>,
    }
    sent.push(req)
    return answer(req)
  })
  return sent
}

const noSleep = { sleep: async () => {} }

function http(options = {}) {
  return new HttpDrive(
    () => 'token',
    () => {},
    { backoff: noSleep, ...options },
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('HttpDrive uses only hidden storage', () => {
  it('every list call passes spaces=appDataFolder, the agreed fields and follows every page', async () => {
    const sent = mockFetch((req) => {
      if (req.url.pathname.endsWith('/files') && req.method === 'GET') {
        const page = req.url.searchParams.get('pageToken')
        return json(
          page ? { files: [rawFile('b')] } : { files: [rawFile('a')], nextPageToken: 'next-page' },
        )
      }
      return json({}, 404)
    })
    const drive = http()
    expect((await drive.list('root')).map((f) => f.id)).toEqual(['a', 'b'])
    await drive.findByName('root', 'vault.json')
    await drive.findFolders({ appProperty: ['vaultdiary', 'root'] })
    await drive.findFolders({ name: 'VaultDiary' })
    const lists = sent.filter((r) => r.url.pathname.endsWith('/drive/v3/files'))
    // Two pages each (the mock always offers a second page).
    expect(lists.length).toBe(8)
    for (const r of lists) {
      expect(r.url.searchParams.get('spaces')).toBe('appDataFolder')
      expect(r.url.searchParams.get('pageSize')).toBe('1000')
      expect(r.url.searchParams.get('orderBy')).toBe('createdTime')
      expect(r.url.searchParams.get('fields')).toBe(
        'nextPageToken,files(id,name,mimeType,size,md5Checksum,modifiedTime,parents,appProperties)',
      )
    }
    expect(lists[1].url.searchParams.get('pageToken')).toBe('next-page')
    expect(lists[5].url.searchParams.get('q')).toBe(
      `mimeType='${FOLDER_MIME}' and trashed=false and appProperties has { key='vaultdiary' and value='root' }`,
    )
    expect(lists[7].url.searchParams.get('q')).toBe(
      `mimeType='${FOLDER_MIME}' and trashed=false and name='VaultDiary'`,
    )
  })

  it('creates the top folder in appDataFolder; subfolders and files go into their parent', async () => {
    const sent = mockFetch((req) => {
      if (req.method === 'POST' && req.url.pathname.endsWith('/drive/v3/files')) {
        return json({ ...rawFile('new-folder'), mimeType: FOLDER_MIME })
      }
      if (req.method === 'POST') return json(rawFile('new-file'))
      return json({}, 404)
    })
    const drive = http()
    await drive.createFolder('VaultDiary', null, { vaultdiary: 'root' })
    await drive.createFolder('entries', 'root-id')
    await drive.createFile('root-id', 'vault.json', new Blob(['{}']))
    expect(JSON.parse(sent[0].body!)).toEqual({
      name: 'VaultDiary',
      mimeType: FOLDER_MIME,
      parents: ['appDataFolder'],
      appProperties: { vaultdiary: 'root' },
    })
    expect(JSON.parse(sent[1].body!).parents).toEqual(['root-id'])
    expect(sent[2].url.searchParams.get('uploadType')).toBe('multipart')
    expect(sent[2].body).toContain('"parents":["root-id"]')
  })

  it('deletes with files.delete (DELETE), never by moving to the trash', async () => {
    const sent = mockFetch((req) =>
      req.method === 'DELETE' ? new Response(null, { status: 204 }) : json({}, 404),
    )
    await http().deleteFile('file-1')
    expect(sent).toHaveLength(1)
    expect(sent[0].method).toBe('DELETE')
    expect(sent[0].url.pathname).toBe('/drive/v3/files/file-1')
    expect(sent[0].body).toBeNull()
  })

  it('a file that is already gone (404) is fine to delete', async () => {
    mockFetch(() => json({ error: { message: 'File not found' } }, 404))
    await expect(http().deleteFile('gone')).resolves.toBeUndefined()
  })

  it('never uses the drive.file scope and never searches My Drive', async () => {
    expect(DRIVE_SCOPE).toBe('https://www.googleapis.com/auth/drive.appdata')
    const sent = mockFetch((req) =>
      req.method === 'GET' && req.url.pathname.endsWith('/files')
        ? json({ files: [] })
        : req.method === 'DELETE'
          ? new Response(null, { status: 204 })
          : json({ ...rawFile('x'), mimeType: FOLDER_MIME }),
    )
    const drive = http()
    await drive.findFolders({ name: 'VaultDiary' })
    await drive.list('x')
    await drive.createFolder('VaultDiary', null)
    await drive.deleteFile('x')
    for (const r of sent) {
      const all = `${r.url} ${r.body ?? ''}`
      expect(all).not.toContain('drive.file')
      expect(r.url.searchParams.get('spaces')).not.toBe('drive')
      expect(all).not.toContain('trashed":true')
    }
  })

  it('asks Google for drive.appdata only, without the scopes granted before', async () => {
    let config: Record<string, unknown> | null = null
    const oauth2 = {
      initTokenClient: (c: Record<string, unknown>) => {
        config = c
        return { requestAccessToken: () => {} }
      },
      revoke: () => {},
      hasGrantedAllScopes: () => true,
    }
    vi.stubGlobal('window', { google: { accounts: { oauth2 } } })
    const { GoogleAuth } = await import('../src/drive/auth')
    await new GoogleAuth('1-a.apps.googleusercontent.com', () => {}).preload()
    expect(config).toMatchObject({
      scope: 'https://www.googleapis.com/auth/drive.appdata',
      include_granted_scopes: false,
    })
  })

  it('refusing the new permission gives a clear message, and signing in again works', async () => {
    let callback: (r: Record<string, unknown>) => void = () => {}
    let granted = false
    const oauth2 = {
      initTokenClient: (c: { callback: typeof callback }) => {
        callback = c.callback
        return { requestAccessToken: () => {} }
      },
      revoke: () => {},
      hasGrantedAllScopes: () => granted,
    }
    vi.stubGlobal('window', { google: { accounts: { oauth2 } } })
    const { GoogleAuth, SCOPE_REFUSED } = await import('../src/drive/auth')
    const auth = new GoogleAuth('1-a.apps.googleusercontent.com', () => {})
    await auth.preload()
    // The user said no on Google's consent screen.
    let attempt = auth.signIn()
    callback({ error: 'access_denied' })
    await expect(attempt).rejects.toThrow(SCOPE_REFUSED)
    // Signed in but unticked the Drive permission.
    attempt = auth.signIn()
    callback({ access_token: 't', expires_in: 3600, scope: 'email' })
    await expect(attempt).rejects.toThrow(/private storage in your Google Drive/)
    expect(auth.hasToken()).toBe(false)
    // Tries again and allows it.
    granted = true
    attempt = auth.signIn()
    callback({ access_token: 't2', expires_in: 3600, scope: DRIVE_SCOPE })
    await attempt
    expect(auth.getToken()).toBe('t2')
  })
})

describe('parallel transfers and the shared backoff', () => {
  it('never runs more than 4 requests at once', async () => {
    let inFlight = 0
    let peak = 0
    mockFetch(async () => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 5))
      inFlight--
      return new Response(new Uint8Array([1, 2, 3]))
    })
    const drive = http()
    const blobs = await Promise.all(
      Array.from({ length: 12 }, (_, i) => drive.download(`file-${i}`)),
    )
    expect(blobs).toHaveLength(12)
    expect(peak).toBe(4)
    expect(drive.slots.peak).toBe(4)
  })

  it('a 403 rate limit slows every request down and retries instead of failing', async () => {
    let rateLimited = 3
    const sleeps: number[] = []
    let now = 0
    mockFetch(() => {
      if (rateLimited > 0) {
        rateLimited--
        return json(
          { error: { code: 403, errors: [{ reason: 'userRateLimitExceeded' }], message: 'slow' } },
          403,
        )
      }
      return new Response(new Uint8Array([7]))
    })
    const drive = http({
      backoff: {
        sleep: async (ms: number) => {
          sleeps.push(ms)
          now += ms
        },
        now: () => now,
        random: () => 0.5,
      },
    })
    const results = await Promise.all([drive.download('a'), drive.download('b')])
    expect(results.map((b) => b.size)).toEqual([1, 1])
    expect(drive.backoff.hits).toBe(3)
    // Waits grow (1 s, 2 s, 4 s …) and are shared: requests waited instead of failing.
    expect(sleeps.length).toBeGreaterThanOrEqual(3)
    expect(Math.max(...sleeps)).toBeGreaterThanOrEqual(2000)
  })

  it('429 and 5xx are retried too; a 403 that is not a rate limit is not', async () => {
    const answers = [json({}, 429), json({}, 503), new Response(new Uint8Array([1]))]
    mockFetch(() => answers.shift()!)
    const drive = http()
    expect((await drive.download('a')).size).toBe(1)
    expect(drive.backoff.hits).toBe(2)

    let calls = 0
    mockFetch(() => {
      calls++
      return json(
        { error: { errors: [{ reason: 'insufficientPermissions' }], message: 'no' } },
        403,
      )
    })
    await expect(http().download('a')).rejects.toThrow(/403/)
    expect(calls).toBe(1)
  })

  it('gives up after a few rate limits and reports the error', async () => {
    let calls = 0
    mockFetch(() => {
      calls++
      return json({}, 429)
    })
    await expect(http().download('a')).rejects.toThrow(/429/)
    expect(calls).toBe(6)
  })
})

// ---------------------------------------------------------------- finding and creating the vault

const VAULT_JSON = JSON.stringify({
  format: 'vaultdiary-vault',
  v: 1,
  vaultId: 'a'.repeat(32),
  wrappers: [],
})

async function hiddenVault(drive: FakeDrive): Promise<VaultLocation> {
  const { location } = await createVaultFolder(drive)
  await drive.createFile(location.rootId, 'vault.json', new Blob([VAULT_JSON]))
  return location
}

/** The old visible VaultDiary folder in My Drive, with a vault in it. */
function oldVisibleFolder(drive: FakeDrive) {
  const root = drive.addMyDriveFile('VaultDiary', null, undefined, FOLDER_MIME, {
    vaultdiary: 'root',
  })
  const entries = drive.addMyDriveFile('entries', root.id, undefined, FOLDER_MIME)
  drive.addMyDriveFile('files', root.id, undefined, FOLDER_MIME)
  drive.addMyDriveFile('vault.json', root.id, new TextEncoder().encode('{}'))
  return { root, entries }
}

describe('finding the vault in hidden storage', () => {
  it('a hidden VaultDiary folder with vault.json is the vault (→ Unlock)', async () => {
    const drive = new FakeDrive()
    const location = await hiddenVault(drive)
    const found = await findVaultFolder(drive)
    expect(found?.location).toEqual(location)
    expect(found?.vaultFile?.name).toBe('vault.json')
  })

  it('folders without vault.json (a half-finished move) are no vault and are never written to', async () => {
    const drive = new FakeDrive()
    const half = await drive.createFolder('VaultDiary', null, { vaultdiary: 'root' })
    await drive.createFolder('entries', half.id)
    const entries = [...drive.files.values()].find((f) => f.name === 'entries')!
    await drive.createFile(entries.id, `${'a'.repeat(32)}.vde`, new Blob(['x']))
    const before = new Map([...drive.files].map(([id, f]) => [id, { ...f }]))
    drive.touched = []

    expect(await findVaultFolder(drive)).toBeNull()
    // Nothing was created or changed by looking.
    expect(drive.touched.every(([op]) => op === 'list')).toBe(true)
    expect(drive.files.size).toBe(before.size)

    // "Create a vault" makes a new folder and never touches the half-finished one.
    const created = await createVaultFolder(drive)
    expect(created.location.rootId).not.toBe(half.id)
    for (const [op, id] of drive.touched) {
      if (op !== 'list') expect([half.id, entries.id]).not.toContain(id)
    }
    for (const [id, f] of before) expect(drive.files.get(id)).toEqual(f)
  })

  it('an empty hidden storage is no vault (→ Create)', async () => {
    expect(await findVaultFolder(new FakeDrive())).toBeNull()
  })

  it('never sees the old visible VaultDiary folder in My Drive', async () => {
    const drive = new FakeDrive()
    oldVisibleFolder(drive)
    expect(await findVaultFolder(drive)).toBeNull()
  })

  it('the oldest folder holding vault.json wins over newer or empty ones', async () => {
    const drive = new FakeDrive()
    await drive.createFolder('VaultDiary', null, { vaultdiary: 'root' }) // no vault.json
    const first = await hiddenVault(drive)
    await hiddenVault(drive)
    expect((await findVaultFolder(drive))?.location.rootId).toBe(first.rootId)
  })

  it('a found vault gets a missing entries/ or files/ subfolder', async () => {
    const drive = new FakeDrive()
    const root = await drive.createFolder('VaultDiary', null, { vaultdiary: 'root' })
    await drive.createFile(root.id, 'vault.json', new Blob(['{}']))
    const found = await findVaultFolder(drive)
    expect(drive.pathOf(found!.location.entriesId)).toBe('VaultDiary/entries')
    expect(drive.pathOf(found!.location.filesId)).toBe('VaultDiary/files')
  })

  it('creating a vault puts nothing in My Drive', async () => {
    const drive = new FakeDrive()
    const { location } = await createVaultFolder(drive)
    await drive.createFile(location.rootId, 'vault.json', new Blob(['{}']))
    expect(drive.listMyDrive()).toEqual([])
    expect([...drive.files.values()].every((f) => f.space === 'appDataFolder')).toBe(true)
  })
})

// ---------------------------------------------------------------- sync on hidden storage

let n = 0
let mk: CryptoKey

beforeEach(async () => {
  mk = await importMasterKey(randomBytes(32))
})

async function device(drive: DriveClient, location: () => VaultLocation | null, extra = {}) {
  const db = new VaultDB(`hidden-${++n}`)
  await db.setKv(
    KV.vaultJson,
    JSON.stringify({ format: 'vaultdiary-vault', v: 1, vaultId: 'a'.repeat(32), wrappers: [] }),
  )
  await db.setKv(KV.vaultDirty, true)
  const session = await VaultSession.open(db, mk)
  const sync = new SyncEngine({
    db,
    session,
    getDrive: () => drive,
    getLocation: location,
    readOnly: false,
    ...extra,
  })
  const uploads = new UploadQueue(db, () => drive, location)
  return { db, session, sync, uploads }
}

const entry = (title: string): Entry => ({ ...newEntry('2026-12-17'), title, body: title })

describe('deletes in hidden storage', () => {
  it('deleting an entry deletes its .vde for good (files.delete, no trash)', async () => {
    const drive = new FakeDrive()
    const location = await hiddenVault(drive)
    const a = await device(drive, () => location)
    const e = entry('to delete')
    await a.session.save(e)
    await a.sync.sync()
    const file = [...drive.files.values()].find((f) => f.name === `${e.id}.vde`)!
    await a.session.remove(e.id)
    await a.sync.sync()
    expect(drive.files.has(file.id)).toBe(false)
    expect(drive.deleted).toContain(file.id)
    expect(a.sync.status.problems).toEqual([])
  })

  it('an attachment file is deleted only once no entry uses it', async () => {
    const drive = new FakeDrive()
    const location = await hiddenVault(drive)
    const a = await device(drive, () => location)
    const att = await a.session.addAttachment(new File([randomBytes(100)], 'photo.jpg'))
    const one = { ...entry('one'), attachments: [att] }
    const two = { ...entry('two (conflict copy)'), attachments: [att] }
    await a.session.save(one)
    await a.session.save(two)
    await a.uploads.kick()
    await a.sync.sync()
    const vdf = () => [...drive.files.values()].find((f) => f.name === `${att.fileId}.vdf`)
    const id = vdf()!.id

    await a.session.remove(one.id)
    await a.sync.sync()
    expect(vdf()).toBeDefined() // still used by "two"

    await a.session.remove(two.id)
    await a.sync.sync()
    expect(vdf()).toBeUndefined()
    expect(drive.deleted).toContain(id)
  })

  it('tombstone rule unchanged: an entry deleted here but edited elsewhere keeps the edit', async () => {
    const drive = new FakeDrive()
    const location = await hiddenVault(drive)
    const a = await device(drive, () => location)
    const b = await device(drive, () => location)
    const e = entry('shared')
    await a.session.save(e)
    await a.sync.sync()
    await b.sync.sync()
    await b.session.save({
      ...e,
      title: 'edited',
      updatedAt: new Date(Date.now() + 5000).toISOString(),
    })
    await b.sync.sync()
    await a.session.remove(e.id)
    await a.sync.sync()
    expect(a.session.entries.get(e.id)?.title).toBe('edited')
    expect(drive.deleted).toEqual([])
  })
})

describe('stored Drive ids from before the move', () => {
  /** A device that synced with the OLD visible folder: every saved id points into My Drive. */
  async function oldDevice(drive: FakeDrive) {
    const old = oldVisibleFolder(drive)
    const db = new VaultDB(`old-${++n}`)
    const session = await VaultSession.open(db, mk)
    const e = entry('written before the move')
    await session.save(e)
    const rec = (await db.entries.get(e.id))!
    const oldFile = drive.addMyDriveFile(`${e.id}.vde`, old.entries.id, rec.data)
    oldFile.md5 = 'old-md5'
    await db.entries.put({
      ...rec,
      dirty: 0,
      driveId: oldFile.id,
      remoteMd5: 'hidden-md5-placeholder',
      syncedUpdatedAt: e.updatedAt,
    })
    await db.setKv(KV.location, { rootId: old.root.id, entriesId: old.entries.id, filesId: 'x' })
    await db.setKv(KV.vaultDriveId, 'mydrive-vault')
    await db.setKv(KV.indexDriveId, 'mydrive-index')
    await db.setKv(
      KV.vaultJson,
      JSON.stringify({ format: 'vaultdiary-vault', v: 1, vaultId: 'a'.repeat(32), wrappers: [] }),
    )
    await db.addUpload(
      {
        fileId: 'f'.repeat(32),
        size: 10,
        sessionUrl: 'https://upload.example/old-session-into-old-folder',
        sessionStartedAt: Date.now(),
        uploaded: 8,
        attempts: 0,
        nextAttemptAt: Date.now() + 60_000,
        lastError: null,
        createdAt: Date.now(),
      },
      new Blob([new Uint8Array(10)]),
    )
    await db.deletes.put({
      path: `files/${'d'.repeat(32)}.vdf`,
      driveId: 'mydrive-old',
      createdAt: 1,
    })
    return { db, e, rec, oldFile }
  }

  it('are all cleared on the first run, once; everything else is kept', async () => {
    const drive = new FakeDrive()
    const { db, e, rec } = await oldDevice(drive)
    const cleared = await clearStoredDriveIds(db)
    expect(cleared).toEqual({
      entries: 1,
      uploads: 1,
      deletes: 1,
      keys: [KV.location, KV.vaultDriveId, KV.indexDriveId],
    })
    expect(await db.getKv(KV.location)).toBeUndefined()
    expect(await db.getKv(KV.vaultDriveId)).toBeUndefined()
    expect(await db.getKv(KV.indexDriveId)).toBeUndefined()
    const after = (await db.entries.get(e.id))!
    expect(after.driveId).toBeNull()
    // Not Drive ids: kept.
    expect(after.data).toEqual(rec.data)
    expect(after.syncedUpdatedAt).toBe(e.updatedAt)
    expect(await db.getKv(KV.vaultJson)).toBeTruthy()
    const upload = (await db.uploads.toArray())[0]
    expect(upload).toMatchObject({ sessionUrl: null, uploaded: 0, nextAttemptAt: 0 })
    expect(await db.uploadBlob('f'.repeat(32))).not.toBeNull()
    expect((await db.deletes.toArray())[0].driveId).toBeNull()
    // Second run: nothing to do.
    expect(await clearStoredDriveIds(db)).toBeNull()
  })

  it('after clearing, sync finds every file again by name in hidden storage and never touches the old folder', async () => {
    const drive = new FakeDrive()
    const { db, e, rec, oldFile } = await oldDevice(drive)
    // The iPhone moved the same bytes into hidden storage.
    const location = await hiddenVault(drive)
    const moved = await drive.createFile(location.entriesId, `${e.id}.vde`, new Blob([rec.data]))
    await db.entries.update(e.id, { remoteMd5: moved.md5 })
    await db.uploads.clear()
    await db.uploadBlobs.clear()
    await clearStoredDriveIds(db)

    const guarded = new HiddenOnlyDrive(drive)
    let found: VaultLocation | null = null
    const session = await VaultSession.open(db, mk)
    const sync = new SyncEngine({
      db,
      session,
      getDrive: () => guarded,
      getLocation: () => found,
      findLocation: async () => (found = (await findVaultFolder(guarded))!.location),
      readOnly: false,
    })
    drive.touched = []
    drive.downloads = []
    await sync.sync()
    expect(sync.status).toMatchObject({ state: 'idle', problems: [] })
    // Same md5: the new id is recorded without downloading the entry again.
    expect((await db.entries.get(e.id))!.driveId).toBe(moved.id)
    expect(drive.downloads).not.toContain(moved.id)

    // An edit goes to the hidden copy, never to the old visible file.
    await session.save({
      ...e,
      title: 'edited after the move',
      updatedAt: new Date(Date.now() + 1000).toISOString(),
    })
    await sync.sync()
    expect(drive.touched.some(([op, id]) => op === 'updateFile' && id === moved.id)).toBe(true)
    expect(drive.touched.map(([, id]) => id).filter((id) => id.startsWith('mydrive'))).toEqual([])
    expect(new TextDecoder().decode(drive.files.get(oldFile.id)!.data)).toBe(
      new TextDecoder().decode(rec.data),
    )

    // Deleting it deletes the hidden copy only.
    await session.remove(e.id)
    await sync.sync()
    expect(drive.files.has(moved.id)).toBe(false)
    expect(drive.files.has(oldFile.id)).toBe(true)
  })

  it('a delete made before the first sync after clearing still reaches hidden storage', async () => {
    const drive = new FakeDrive()
    const location = await hiddenVault(drive)
    const a = await device(drive, () => location)
    const e = entry('synced')
    await a.session.save(e)
    await a.sync.sync()
    await a.db.deleteKv(KV.driveSpace)
    await clearStoredDriveIds(a.db)
    await a.session.remove(e.id)
    await a.sync.sync()
    expect([...drive.files.values()].some((f) => f.name === `${e.id}.vde`)).toBe(false)
  })
})

describe('the write guard', () => {
  it('refuses ids that did not come from a hidden-storage list in this session', async () => {
    const drive = new FakeDrive()
    const { root } = oldVisibleFolder(drive)
    const oldFile = drive.addMyDriveFile('old.vde', root.id, new Uint8Array([1]))
    const location = await hiddenVault(drive)
    const guarded = new HiddenOnlyDrive(drive)
    drive.touched = []
    const blob = new Blob(['x'])
    await expect(guarded.updateFile(oldFile.id, blob)).rejects.toBeInstanceOf(UnknownDriveIdError)
    await expect(guarded.deleteFile(oldFile.id)).rejects.toBeInstanceOf(UnknownDriveIdError)
    await expect(guarded.download(oldFile.id)).rejects.toBeInstanceOf(UnknownDriveIdError)
    await expect(guarded.createFile(root.id, 'x.vde', blob)).rejects.toBeInstanceOf(
      UnknownDriveIdError,
    )
    await expect(guarded.startResumable(root.id, 'x.vdf', 1)).rejects.toBeInstanceOf(
      UnknownDriveIdError,
    )
    await expect(guarded.list(root.id)).rejects.toBeInstanceOf(UnknownDriveIdError)
    // Even a hidden folder's id is refused until this session has found it by listing.
    await expect(guarded.list(location.rootId)).rejects.toBeInstanceOf(UnknownDriveIdError)
    expect(drive.touched).toEqual([]) // nothing reached Drive

    const found = await findVaultFolder(guarded)
    const [vaultJson] = await guarded.findByName(found!.location.rootId, 'vault.json')
    await expect(guarded.updateFile(vaultJson.id, blob)).resolves.toMatchObject({
      id: vaultJson.id,
    })
    const created = await guarded.createFile(found!.location.entriesId, 'new.vde', blob)
    await expect(guarded.deleteFile(created.id)).resolves.toBeUndefined()
    // Still refused: the old file never appeared in a hidden-storage list.
    await expect(guarded.updateFile(oldFile.id, blob)).rejects.toBeInstanceOf(UnknownDriveIdError)
  })
})

describe('upload queue', () => {
  it('uploads up to 4 attachments at once', async () => {
    const drive = new FakeDrive()
    const location = await hiddenVault(drive)
    const a = await device(drive, () => location)
    for (let i = 0; i < 9; i++) {
      await a.session.addAttachment(new File([randomBytes(1000)], `f${i}.bin`))
    }
    let inFlight = 0
    let peak = 0
    const real = drive.putSlice.bind(drive)
    drive.putSlice = async (...args) => {
      inFlight++
      peak = Math.max(peak, inFlight)
      await new Promise((r) => setTimeout(r, 10))
      try {
        return await real(...args)
      } finally {
        inFlight--
      }
    }
    await a.uploads.kick()
    expect(await a.db.uploads.count()).toBe(0)
    expect(peak).toBe(4)
    expect([...drive.files.values()].filter((f) => f.name.endsWith('.vdf'))).toHaveLength(9)
  })
})
