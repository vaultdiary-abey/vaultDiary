// Paste and drop rules, an entry as plain text, delete with Undo, and complete encrypted copies.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  buildEncryptedCopy,
  describeFiles,
  planEncryptedCopy,
  type CopyItem,
} from '../src/core/encryptedCopy'
import { VaultSession } from '../src/core/session'
import { randomBytes } from '../src/crypto/bytes'
import { importMasterKey } from '../src/crypto/container'
import { FakeDrive } from '../src/drive/fake'
import { createVaultFolder, type VaultLocation } from '../src/drive/vaultFolder'
import { decidePaste, nameClipboardImage } from '../src/lib/incoming'
import { entryAsText, readableText } from '../src/lib/plainEntry'
import { readZip } from '../src/lib/zip'
import { defaultTitle, newEntry, type Entry } from '../src/model/entry'
import { KV, VaultDB } from '../src/storage/db'
import { SyncEngine } from '../src/sync/sync'
import { UploadQueue } from '../src/sync/uploads'

const file = (name: string, type = '') => new File(['x'], name, { type })

describe('pasting into the editor', () => {
  it('leaves plain text to the browser', () => {
    expect(decidePaste([], 'hello', '<b>hello</b>')).toEqual({ files: [], insertText: true })
  })
  it('attaches a screenshot or an image copied from a web page', () => {
    const f = file('image.png', 'image/png')
    expect(decidePaste([f], '', '<img src="x">')).toEqual({ files: [f], insertText: false })
  })
  it('attaches copied files without inserting their names or paths', () => {
    const files = [file('a b.pdf'), file('c.mov')]
    expect(decidePaste(files, 'a b.pdf\nc.mov').insertText).toBe(false)
    expect(decidePaste(files, 'C:\\Docs\\a b.pdf\r\n/home/me/c.mov').insertText).toBe(false)
    expect(decidePaste(files, 'a b.pdf\nc.mov').files).toEqual(files)
  })
  it('takes only the text when Word or Excel adds a picture of it', () => {
    const pic = file('image.png', 'image/png')
    expect(decidePaste([pic], 'A1\tB1', '<table></table>')).toEqual({ files: [], insertText: true })
  })
  it('takes both when text and real files come together', () => {
    const f = file('IMG_1.jpg', 'image/jpeg')
    expect(decidePaste([f], 'At the beach', '<p>')).toEqual({ files: [f], insertText: true })
  })
  it('names clipboard images after the moment and keeps real names', () => {
    const now = new Date(2026, 11, 23, 9, 5, 7)
    const png = nameClipboardImage(file('image.png', 'image/png'), now)
    expect(png.name).toBe('Pasted image 2026-12-23 09.05.07.png')
    expect(png.type).toBe('image/png')
    expect(nameClipboardImage(file('image.png', 'image/png'), now, 1).name).toContain('(2).png')
    expect(nameClipboardImage(file('IMG_1.HEIC'), now).name).toBe('IMG_1.HEIC')
  })
})

describe('an entry as plain text', () => {
  it('drops the formatting and keeps the lines', () => {
    const md =
      '# Trip\n\nA **bold** and _quiet_ day\nsecond line\n\n- one\n- two\n  - deeper\n\n' +
      '1. first\n2. next\n\n> quoted\n\n[site](https://example.com) & `code` <b>x</b>\n\n- [x] done\n- [ ] open'
    expect(readableText(md)).toBe(
      'Trip\n\nA bold and quiet day\nsecond line\n\n• one\n• two\n  • deeper\n\n' +
        '1. first\n2. next\n\nquoted\n\nsite (https://example.com) & code x\n\n[x] done\n[ ] open',
    )
  })
  it('starts with the title and date, leaving out an automatic title', () => {
    const e = { ...newEntry('2026-03-05'), title: 'Rainy day', body: 'Stayed in.' }
    expect(entryAsText(e)).toMatch(/^Rainy day\n[^\n]*2026[^\n]*\n\nStayed in\.$/)
    const auto = { ...e, title: defaultTitle(e.date, 2) }
    expect(entryAsText(auto)).not.toContain('Entry 2')
  })
})

let drive: FakeDrive
let location: VaultLocation
let mk: CryptoKey
let n = 0

beforeEach(async () => {
  drive = new FakeDrive()
  location = (await createVaultFolder(drive)).location
  mk = await importMasterKey(randomBytes(32))
})

async function device() {
  const db = new VaultDB(`actions-${++n}`)
  const vault = { format: 'vaultdiary-vault', v: 1, vaultId: 'a'.repeat(32), wrappers: [] }
  await db.setKv(KV.vaultJson, JSON.stringify(vault))
  if (n % 2) await db.setKv(KV.vaultDirty, true)
  const session = await VaultSession.open(db, mk)
  const sync = new SyncEngine({
    db,
    session,
    getDrive: () => drive,
    getLocation: () => location,
    readOnly: false,
  })
  const uploads = new UploadQueue(
    db,
    () => drive,
    () => location,
  )
  return { db, session, sync, uploads }
}

const entry = (over: Partial<Entry> = {}): Entry => ({
  ...newEntry('2026-03-05'),
  title: 'One',
  body: 'text',
  ...over,
})
const driveNames = () => [...drive.files.values()].filter((f) => !f.trashed).map((f) => f.name)

describe('delete with Undo', () => {
  it('hides the entry at once and brings back exactly the same one', async () => {
    const a = await device()
    const e = entry()
    await a.session.save(e)
    await a.sync.sync()
    const before = await a.db.entries.get(e.id)
    expect(a.session.hold(e.id)).toBe(true)
    expect(a.session.list()).toHaveLength(0)
    await a.sync.sync() // a sync in the meantime changes nothing either
    expect(a.session.list()).toHaveLength(0)
    expect(driveNames()).toContain(`${e.id}.vde`)
    expect(a.session.unhold(e.id)).toBe(true)
    expect(a.session.entries.get(e.id)).toEqual(e)
    expect(await a.db.entries.get(e.id)).toEqual(before)
    expect(a.sync.status.pendingEntries).toBe(0)
  })

  it('deletes for good afterwards, with its attachments', async () => {
    const a = await device()
    const att = await a.session.addAttachment(file('a.txt'))
    await a.uploads.kick()
    const e = entry({ attachments: [att] })
    await a.session.save(e)
    await a.sync.sync()
    a.session.hold(e.id)
    await a.session.removeHeld(e.id)
    await a.sync.sync()
    expect(driveNames()).not.toContain(`${e.id}.vde`)
    expect(driveNames()).not.toContain(`${att.fileId}.vdf`)
    expect(a.session.unhold(e.id)).toBe(false)
  })

  it('keeps a file that a held entry still uses', async () => {
    const a = await device()
    const att = await a.session.addAttachment(file('shared.txt'))
    const one = entry({ attachments: [att] })
    const two = entry({ attachments: [att] })
    await a.session.save(one)
    await a.session.save(two)
    a.session.hold(one.id)
    await a.session.remove(two.id)
    expect(await a.db.uploadBlob(att.fileId)).not.toBeNull()
    a.session.unhold(one.id)
    expect(a.session.isReferenced(att.fileId)).toBe(true)
  })

  it("keeps another device's edit that arrives before the time is up", async () => {
    const a = await device()
    const b = await device()
    const e = entry()
    await a.session.save(e)
    await a.sync.sync()
    await b.sync.sync()
    a.session.hold(e.id)
    await b.session.save({ ...e, body: 'edited', updatedAt: '2030-01-01T00:00:00.000Z' })
    await b.sync.sync()
    await a.sync.sync()
    await a.session.removeHeld(e.id)
    expect(a.session.entries.get(e.id)?.body).toBe('edited')
  })
})

describe('encrypted copy', () => {
  const plan = (d: Awaited<ReturnType<typeof device>>) =>
    planEncryptedCopy({ drive, db: d.db, session: d.session, location })
  const fetcher = (d: Awaited<ReturnType<typeof device>>) => async (i: CopyItem) =>
    i.from === 'device'
      ? i.data
      : i.from === 'queue'
        ? (await d.db.uploadBlob(i.fileId))!
        : drive.download(i.id)

  it('includes files and entries this device has not uploaded yet', async () => {
    const a = await device()
    await a.session.save(entry())
    await a.sync.sync()
    const att = await a.session.addAttachment(file('waiting.jpg', 'image/jpeg'))
    const late = entry({ attachments: [att] })
    await a.session.save(late)
    const p = await plan(a)
    expect(p.missing).toEqual([])
    const zip = await buildEncryptedCopy(p, fetcher(a), 2, () => {})
    const paths = (await readZip(zip)).map((f) => f.path)
    expect(paths).toContain(`VaultDiary/files/${att.fileId}.vdf`)
    expect(paths).toContain(`VaultDiary/entries/${late.id}.vde`)
    expect(new Set(paths).size).toBe(paths.length)
  })

  it("uses this device's version of an entry whose edit isn't in Drive", async () => {
    const a = await device()
    const e = entry()
    await a.session.save(e)
    await a.sync.sync()
    await a.session.save({ ...e, body: 'newer', updatedAt: '2030-01-01T00:00:00.000Z' })
    const items = (await plan(a)).items.filter((i) => i.path.endsWith(`${e.id}.vde`))
    expect(items).toHaveLength(1)
    expect(items[0].from).toBe('device')
  })

  it('reports attachments that only another device has', async () => {
    const a = await device()
    const b = await device()
    const att = await a.session.addAttachment(file('IMG_1.jpg', 'image/jpeg'))
    await a.session.save(entry({ attachments: [att] }))
    await a.sync.sync() // the entry goes up, its photo is still queued
    await b.sync.sync()
    const p = await plan(b)
    expect(p.missing.map((m) => m.name)).toEqual(['IMG_1.jpg'])
    expect(p.missingBytes).toBe(att.size)
    await a.uploads.kick()
    expect((await plan(b)).missing).toEqual([])
  })

  it('does not stop at 4 GB: such a copy is downloaded and made (ZIP64)', async () => {
    let fetched = 0
    const huge: CopyItem = { from: 'drive', id: 'x', path: 'VaultDiary/x', size: 5 * 1024 ** 3 }
    const p = { items: [huge], bytes: huge.size, missing: [], missingBytes: 0 }
    const get = async () => (fetched++, new Blob(['x']))
    expect(await readZip(await buildEncryptedCopy(p, get, 4, () => {}))).toHaveLength(1)
    expect(fetched).toBe(1)
  })

  it('describes what is missing', () => {
    const att = (name: string) => ({ fileId: name, name, mime: '', size: 1 })
    expect(describeFiles([att('a.jpg'), att('b.png'), att('c.mov')])).toBe('2 photos and 1 video')
    expect(describeFiles([att('a.zip')])).toBe('1 file')
    expect(describeFiles([att('a.jpg'), att('b.mp4'), att('c.zip')])).toBe(
      '1 photo, 1 video and 1 other file',
    )
  })
})
