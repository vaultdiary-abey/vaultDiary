// Diaries without recovery words, adding and replacing them (FORMAT.md revision 5).
import 'fake-indexeddb/auto'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { importMasterKey } from '../src/crypto/container'
import { NoRecoveryWordsError, WrongSecretError } from '../src/crypto/errors'
import {
  createVault,
  hasRecoveryWords,
  makeRecoveryWords,
  parseVault,
  recoveryWordsSetUpAt,
  rewrapPassphrase,
  unwrapWithPassphrase,
  unwrapWithRecoveryWords,
  type NewRecoveryWords,
  type PassphraseWrapper,
  type VaultFile,
} from '../src/crypto/vault'
import { applyVaultOps, mergeVault, type VaultOp } from '../src/crypto/vaultMerge'
import { VaultSession } from '../src/core/session'
import { FakeDrive } from '../src/drive/fake'
import { createVaultFolder, type VaultLocation } from '../src/drive/vaultFolder'
import { showRecoveryNotice, showRecoveryReminder } from '../src/model/reminders'
import { collect, unlock, type InputFile } from '../src/recovery/core'
import { KV, VaultDB } from '../src/storage/db'
import { SyncEngine } from '../src/sync/sync'
import {
  adoptRemoteVault,
  recordVaultOps,
  RecoveryWordsSetUpElsewhereError,
} from '../src/sync/vaultOps'
import { FIXTURE, SECRETS, walk } from './fixtureFiles'

const FAST = { memoryKiB: 8192, iterations: 1, parallelism: 1 }
const PASS = 'only a passphrase'

async function plainVault() {
  const { vault, recoveryWords } = await createVault(PASS, FAST, { withRecoveryWords: false })
  return { vault, recoveryWords, rawMk: await unwrapWithPassphrase(vault, PASS) }
}

const op = (made: NewRecoveryWords): VaultOp => ({
  op: 'setRecovery',
  wrapper: made.wrapper,
  ...(made.replaces === undefined ? {} : { replaces: made.replaces }),
})
const add = (vault: VaultFile, made: NewRecoveryWords) => applyVaultOps(vault, [op(made)]).vault
const json = (v: VaultFile) => JSON.stringify(v, null, 2)

describe('a diary without recovery words', () => {
  it('has only the passphrase wrapper, and says so when words are typed', async () => {
    const { vault, recoveryWords } = await plainVault()
    expect(recoveryWords).toEqual([])
    expect(vault.wrappers.map((w) => w.type)).toEqual(['passphrase'])
    expect(hasRecoveryWords(vault)).toBe(false)
    expect(recoveryWordsSetUpAt(vault)).toBeNull()
    const typed = unwrapWithRecoveryWords(parseVault(json(vault)), SECRETS.recoveryWords)
    await expect(typed).rejects.toThrow(NoRecoveryWordsError)
    await expect(typed).rejects.toThrow('No recovery words were set up for this diary')
  })

  it('gets words later: they open it, and nothing else in vault.json changes', async () => {
    const { vault, rawMk } = await plainVault()
    const extra = { type: 'future', id: 'x', data: 1 }
    const base = { ...vault, wrappers: [...vault.wrappers, extra], note: 'kept' } as VaultFile
    const made = await makeRecoveryWords(base, rawMk, new Date('2026-12-22T01:02:03.000Z'))
    expect(made.words).toHaveLength(24)
    expect(made.replaces).toBeUndefined()
    const next = add(base, made)
    expect(next.wrappers).toEqual([vault.wrappers[0], made.wrapper, extra])
    expect(Object.keys(made.wrapper).at(-1)).toBe('updatedAt')
    expect(recoveryWordsSetUpAt(next)).toBe('2026-12-22T01:02:03.000Z')
    expect((next as unknown as { note: string }).note).toBe('kept')
    expect(await unwrapWithRecoveryWords(next, made.words)).toEqual(rawMk)
    expect(await unwrapWithPassphrase(next, PASS)).toEqual(rawMk)
  })

  it('replacing them stops the old words', async () => {
    const { vault, rawMk } = await plainVault()
    const first = await makeRecoveryWords(vault, rawMk)
    const one = add(vault, first)
    const second = await makeRecoveryWords(one, rawMk)
    expect(second.replaces).toBe(first.wrapper.ct)
    const two = add(one, second)
    expect(two.wrappers.filter((w) => w.type === 'recovery')).toHaveLength(1)
    expect(await unwrapWithRecoveryWords(two, second.words)).toEqual(rawMk)
    await expect(unwrapWithRecoveryWords(two, first.words)).rejects.toThrow(WrongSecretError)
  })

  it('an older diary shows the day it was made', async () => {
    const { vault } = await createVault(PASS, FAST)
    expect(recoveryWordsSetUpAt(vault)).toBe(vault.createdAt)
  })
})

describe('recovery words made on two devices', () => {
  it('the first ones stay, and the second device is told', async () => {
    const { vault, rawMk } = await plainVault()
    const a = await makeRecoveryWords(vault, rawMk)
    const b = await makeRecoveryWords(vault, rawMk)
    const drive = add(vault, a)
    const merged = mergeVault(json(drive), add(vault, b), [op(b)])
    expect(merged.recoveryWordsLost).toBe(true)
    expect(merged.notes.join()).toContain('Another device')
    expect(await unwrapWithRecoveryWords(merged.vault, a.words)).toEqual(rawMk)
    await expect(unwrapWithRecoveryWords(merged.vault, b.words)).rejects.toThrow(WrongSecretError)
  })

  it('agreeing to replace one set never replaces another', async () => {
    const { vault, rawMk } = await plainVault()
    const old = add(vault, await makeRecoveryWords(vault, rawMk))
    const a = await makeRecoveryWords(old, rawMk)
    const b = await makeRecoveryWords(old, rawMk)
    const drive = mergeVault(json(old), add(old, a), [op(a)])
    expect(drive.recoveryWordsLost).toBe(false)
    const merged = mergeVault(json(drive.vault), add(old, b), [op(b)])
    expect(merged.recoveryWordsLost).toBe(true)
    expect(await unwrapWithRecoveryWords(merged.vault, a.words)).toEqual(rawMk)
  })

  it('pushing again after a lost answer is not a loss', async () => {
    const { vault, rawMk } = await plainVault()
    const a = await makeRecoveryWords(vault, rawMk)
    const one = add(vault, a)
    const b = await makeRecoveryWords(one, rawMk)
    const two = add(one, b)
    // Drive already has the result of both; the device doesn't know and sends them again.
    const merged = mergeVault(json(two), two, [op(a), op(b)])
    expect(merged.recoveryWordsLost).toBe(false)
    expect(await unwrapWithRecoveryWords(merged.vault, b.words)).toEqual(rawMk)
  })

  it('a new passphrase on one device and words on another are both kept', async () => {
    const { vault, rawMk } = await plainVault()
    const changed = await rewrapPassphrase(vault, rawMk, 'a newer passphrase', FAST)
    const wrapper = changed.wrappers[0] as PassphraseWrapper
    const made = await makeRecoveryWords(vault, rawMk)
    const drive = applyVaultOps(vault, [{ op: 'setPassphrase', wrapper }]).vault
    const merged = mergeVault(json(drive), add(vault, made), [op(made)])
    expect(merged.recoveryWordsLost).toBe(false)
    expect(await unwrapWithRecoveryWords(merged.vault, made.words)).toEqual(rawMk)
    expect(await unwrapWithPassphrase(merged.vault, 'a newer passphrase')).toEqual(rawMk)
  })
})

describe('recovery words through sync', () => {
  let drive: FakeDrive
  let location: VaultLocation
  let n = 0

  beforeEach(async () => {
    drive = new FakeDrive()
    location = (await createVaultFolder(drive)).location
  })

  async function devices() {
    const { vault, rawMk } = await plainVault()
    await drive.createFile(location.rootId, 'vault.json', new Blob([json(vault)]))
    const make = async () => {
      const db = new VaultDB(`words-${++n}`)
      await db.setKv(KV.vaultJson, json(vault))
      const device = { db, lost: 0, changes: 0, sync: null as unknown as SyncEngine }
      device.sync = new SyncEngine({
        db,
        session: await VaultSession.open(db, await importMasterKey(rawMk)),
        getDrive: () => drive,
        getLocation: () => location,
        readOnly: false,
        onVaultChanged: () => device.changes++,
        onRecoveryWordsLost: () => device.lost++,
      })
      await device.sync.sync()
      return device
    }
    return { vault, rawMk, a: await make(), b: await make() }
  }
  const local = async (db: VaultDB) => parseVault((await db.getKv<string>(KV.vaultJson))!)
  const onDrive = async () => {
    const f = [...drive.files.values()].find((x) => x.name === 'vault.json' && !x.trashed)!
    return parseVault(new TextDecoder().decode(f.data))
  }

  it('words made on one device open the diary on the other', async () => {
    const { vault, rawMk, a, b } = await devices()
    const made = await makeRecoveryWords(vault, rawMk)
    await recordVaultOps(a.db, [op(made)])
    await a.sync.sync()
    await b.sync.sync()
    expect(await unwrapWithRecoveryWords(await local(b.db), made.words)).toEqual(rawMk)
    expect([a.lost, b.lost]).toEqual([0, 0])
  })

  it('both offline: the first to sync wins, the other is told, both agree', async () => {
    const { vault, rawMk, a, b } = await devices()
    const wa = await makeRecoveryWords(vault, rawMk)
    const wb = await makeRecoveryWords(vault, rawMk)
    await recordVaultOps(a.db, [op(wa)])
    await recordVaultOps(b.db, [op(wb)])
    await a.sync.sync()
    await b.sync.sync()
    expect([a.lost, b.lost]).toEqual([0, 1])
    for (const v of [await onDrive(), await local(a.db), await local(b.db)]) {
      expect(await unwrapWithRecoveryWords(v, wa.words)).toEqual(rawMk)
    }
    // The other device then agrees to replace them.
    const again = await makeRecoveryWords(await local(b.db), rawMk)
    await recordVaultOps(b.db, [op(again)])
    await b.sync.sync()
    expect(b.lost).toBe(1)
    expect(await unwrapWithRecoveryWords(await onDrive(), again.words)).toEqual(rawMk)
  })

  it("another device's words arriving while new ones are on screen: nothing is written", async () => {
    const { vault, rawMk, a, b } = await devices()
    const wb = await makeRecoveryWords(vault, rawMk)
    await recordVaultOps(a.db, [op(await makeRecoveryWords(vault, rawMk))])
    await a.sync.sync()
    await b.sync.sync()
    const before = await b.db.getKv<string>(KV.vaultJson)
    await expect(recordVaultOps(b.db, [op(wb)])).rejects.toThrow(RecoveryWordsSetUpElsewhereError)
    expect(await b.db.getKv(KV.vaultJson)).toBe(before)
    expect(await b.db.getKv(KV.vaultDirty)).toBeFalsy()
  })

  it("taking over Drive's copy keeps a change that is still waiting here", async () => {
    const { vault, rawMk, a } = await devices()
    const made = await makeRecoveryWords(vault, rawMk)
    await recordVaultOps(a.db, [op(made)])
    const other = { ...vault, wrappers: [...vault.wrappers, { type: 'future', id: 'z' }] }
    const adopted = parseVault((await adoptRemoteVault(a.db, json(other), 'md5'))!)
    expect(adopted.wrappers.map((w) => w.type)).toEqual(['passphrase', 'recovery', 'future'])
    expect(await a.db.getKv(KV.vaultDirty)).toBe(true)
    await a.sync.sync()
    expect(await unwrapWithRecoveryWords(await onDrive(), made.words)).toEqual(rawMk)
  })
})

describe('recovery tool with an older vault.json from before the words', () => {
  const files = (): InputFile[] =>
    [...walk(join(FIXTURE, 'VaultDiary'))].map(([path, data]) => ({
      path: `VaultDiary/${path}`,
      blob: new Blob([new Uint8Array(data)]),
    }))
  const older = async (): Promise<InputFile> => {
    const current = files().find((f) => f.path.endsWith('/vault.json'))!
    const vault = parseVault(await current.blob.text())
    const wrappers = vault.wrappers.filter((w) => w.type !== 'recovery')
    return { path: 'old/vault.json', blob: new Blob([json({ ...vault, wrappers })]) }
  }

  it('accepts the words whichever copy is read first', async () => {
    for (const order of [
      [await older(), ...files()],
      [...files(), await older()],
    ]) {
      const mk = await unlock(await collect(order), { words: SECRETS.recoveryWords })
      expect(mk).toBeTruthy()
    }
  })

  it('says wrong words are wrong, and that there are none when no copy has any', async () => {
    const wrong = { words: [...Array(23).fill('abandon'), 'art'].join(' ') }
    await expect(unlock(await collect([await older(), ...files()]), wrong)).rejects.toThrow(
      WrongSecretError,
    )
    await expect(unlock(await collect([await older()]), wrong)).rejects.toThrow(
      NoRecoveryWordsError,
    )
  })
})

describe('reminders to save recovery words', () => {
  const now = new Date('2026-12-22T12:00:00Z')
  const ago = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString()

  it('the notice shows from the first entry; "Later" hides it for three days only', () => {
    const show = (laterAt: string | null, entries = 1, hasWords = false) =>
      showRecoveryNotice({ hasWords, entries, laterAt, now })
    expect(show(null)).toBe(true)
    expect(show(null, 0)).toBe(false)
    expect(show(null, 5, true)).toBe(false)
    expect(show(ago(0))).toBe(false)
    expect(show(ago(2.9))).toBe(false)
    expect(show(ago(3))).toBe(true)
    expect(show(ago(-5))).toBe(true) // a clock that was wrong
    expect(show('nonsense')).toBe(true)
  })

  it('the stronger reminder comes once, at 10 entries', () => {
    const show = (entries: number, shown = false, hasWords = false) =>
      showRecoveryReminder({ hasWords, entries, shown })
    expect([show(9), show(10), show(11), show(10, true), show(10, false, true)]).toEqual([
      false,
      true,
      true,
      false,
      false,
    ])
  })
})
