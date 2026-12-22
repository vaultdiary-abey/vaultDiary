// The unlocked vault: decrypted entries in memory, encrypted copies in IndexedDB.
// Locking drops this object; the master key is a non-extractable CryptoKey referenced only here.
import { randomId } from '../crypto/bytes'
import {
  blobSource,
  decryptJson,
  decryptToBlob,
  encryptJson,
  encryptToBlob,
} from '../crypto/container'
import {
  compareEntriesDesc,
  derivedFileIds,
  parseEntry,
  parseIndex,
  type Attachment,
  type Entry,
  type EntrySummary,
} from '../model/entry'
import { blobType } from '../media/kind'
import { defaultSettings, parseSettings, type Settings } from '../model/settings'
import { KV, type EntryRecord, type VaultDB } from '../storage/db'
import { Emitter } from './emitter'

export type ListItem = { kind: 'entry'; entry: Entry } | { kind: 'summary'; summary: EntrySummary }

export class VaultSession extends Emitter {
  readonly db: VaultDB
  private mk: CryptoKey | null
  readonly entries = new Map<string, Entry>()
  /** From index.vdi, for entries this device hasn't downloaded yet. */
  readonly summaries = new Map<string, EntrySummary>()
  readonly problems: string[] = []
  /** Deleted entries that can still be undone: out of the diary, unchanged in storage. */
  private readonly held = new Map<string, Entry>()
  /** Decrypted settings.vds (templates, prompts switch). */
  settings: Settings = defaultSettings()
  /** Set by the app so local changes trigger a sync soon after. */
  onLocalChange: () => void = () => {}

  private constructor(db: VaultDB, mk: CryptoKey) {
    super()
    this.db = db
    this.mk = mk
  }

  static async open(db: VaultDB, mk: CryptoKey): Promise<VaultSession> {
    const s = new VaultSession(db, mk)
    for (const rec of await db.entries.toArray()) {
      if (rec.deleted) continue
      try {
        s.entries.set(rec.id, await s.decryptEntry(rec.data, rec.id))
      } catch (e) {
        s.problems.push(`Local copy of entry ${rec.id} is unreadable: ${(e as Error).message}`)
      }
    }
    await s.loadIndexCache()
    await s.loadSettings()
    return s
  }

  private async loadSettings(): Promise<void> {
    const data = await this.db.getKv<Uint8Array>(KV.settingsData)
    if (!data) return
    try {
      this.settings = await this.decryptSettings(data)
    } catch (e) {
      this.problems.push(`Saved settings are unreadable: ${(e as Error).message}`)
    }
  }

  async decryptSettings(data: Uint8Array): Promise<Settings> {
    return parseSettings(await decryptJson<unknown>(this.key, data, { expectedKind: 'settings' }))
  }

  encryptSettings(settings: Settings): Promise<Uint8Array<ArrayBuffer>> {
    return encryptJson(this.key, randomId(), 'settings', settings)
  }

  /** Saves settings locally (encrypted) and marks them for upload. */
  async saveSettings(next: Settings): Promise<void> {
    const data = await this.encryptSettings(next)
    await this.db.transaction('rw', this.db.kv, async () => {
      await this.db.setKv(KV.settingsData, data)
      await this.db.setKv(KV.settingsDirty, true)
      await this.db.setKv(KV.settingsRev, ((await this.db.getKv<number>(KV.settingsRev)) ?? 0) + 1)
    })
    this.settings = next
    this.emit()
    this.onLocalChange()
  }

  /** Used by sync: settings merged with another device's. */
  async applySettings(next: Settings, data: Uint8Array): Promise<void> {
    await this.db.setKv(KV.settingsData, data)
    this.settings = next
    this.emit()
  }

  get key(): CryptoKey {
    if (!this.mk) throw new Error('The vault is locked.')
    return this.mk
  }

  get locked(): boolean {
    return this.mk === null
  }

  lock(): void {
    this.mk = null
    this.entries.clear()
    this.held.clear()
    this.summaries.clear()
    this.emit()
  }

  async decryptEntry(data: Uint8Array, expectedId: string): Promise<Entry> {
    const raw = await decryptJson<unknown>(this.key, data, { expectedId, expectedKind: 'entry' })
    return parseEntry(raw, expectedId)
  }

  encryptEntry(entry: Entry): Promise<Uint8Array<ArrayBuffer>> {
    return encryptJson(this.key, entry.id, 'entry', entry)
  }

  async loadIndexCache(): Promise<void> {
    const data = await this.db.getKv<Uint8Array>(KV.indexData)
    if (!data) return
    try {
      const plain = await decryptJson<unknown>(this.key, data, { expectedKind: 'index' })
      this.setSummaries(parseIndex(plain).entries)
    } catch (e) {
      this.problems.push(`Cached index is unreadable: ${(e as Error).message}`)
    }
  }

  setSummaries(list: EntrySummary[]): void {
    this.summaries.clear()
    for (const s of list) {
      if (!this.entries.has(s.id) && !this.held.has(s.id)) this.summaries.set(s.id, s)
    }
    this.emit()
  }

  /** Entries plus not-yet-downloaded summaries, newest first. */
  list(): ListItem[] {
    const items: ListItem[] = [...this.entries.values()].map((entry) => ({ kind: 'entry', entry }))
    for (const summary of this.summaries.values()) {
      if (!this.entries.has(summary.id)) items.push({ kind: 'summary', summary })
    }
    const pick = (i: ListItem) => (i.kind === 'entry' ? i.entry : i.summary)
    return items.sort((a, b) => compareEntriesDesc(pick(a), pick(b)))
  }

  /** Days that have at least one entry, with counts. */
  dayCounts(): Map<string, number> {
    const counts = new Map<string, number>()
    for (const item of this.list()) {
      const date = item.kind === 'entry' ? item.entry.date : item.summary.date
      counts.set(date, (counts.get(date) ?? 0) + 1)
    }
    return counts
  }

  /** Saves locally (encrypted) and marks the entry for upload. */
  async save(entry: Entry): Promise<void> {
    const data = await this.encryptEntry(entry)
    await this.db.transaction('rw', this.db.entries, async () => {
      const rec = await this.db.entries.get(entry.id)
      const next: EntryRecord = rec
        ? { ...rec, data, rev: rec.rev + 1, dirty: 1, deleted: 0 }
        : {
            id: entry.id,
            data,
            rev: 1,
            dirty: 1,
            deleted: 0,
            driveId: null,
            remoteMd5: null,
            syncedUpdatedAt: null,
            pushingUpdatedAt: null,
          }
      await this.db.entries.put(next)
    })
    this.entries.set(entry.id, entry)
    this.held.delete(entry.id)
    this.summaries.delete(entry.id)
    this.emit()
    this.onLocalChange()
  }

  /** First half of a deletion with Undo: hides the entry without touching storage. */
  hold(id: string): boolean {
    const entry = this.entries.get(id)
    if (!entry) return false
    this.held.set(id, entry)
    this.entries.delete(id)
    this.emit()
    return true
  }

  /** Undo: the held entry is back as it was. False if it is gone (deleted on another device). */
  unhold(id: string): boolean {
    const entry = this.held.get(id)
    if (!entry) return this.entries.has(id)
    this.held.delete(id)
    this.entries.set(id, entry)
    this.emit()
    return true
  }

  /**
   * Second half: really deletes it. If another device's newer version arrived meanwhile, that
   * version is kept (as sync does for an entry deleted here and edited elsewhere).
   */
  async removeHeld(id: string): Promise<void> {
    if (!this.held.has(id)) return
    await this.remove(id)
  }

  async remove(id: string): Promise<void> {
    const entry = this.held.get(id) ?? this.entries.get(id)
    await this.db.transaction('rw', this.db.entries, async () => {
      const rec = await this.db.entries.get(id)
      if (!rec) return
      // Never reached Drive: just forget it. (A synced entry whose Drive id was cleared for the
      // move to hidden storage still has syncedUpdatedAt, so its deletion is synced.)
      if (!rec.driveId && !rec.syncedUpdatedAt) await this.db.entries.delete(id)
      else await this.db.entries.put({ ...rec, rev: rec.rev + 1, dirty: 1, deleted: 1 })
    })
    this.entries.delete(id)
    this.held.delete(id)
    this.summaries.delete(id)
    if (entry) for (const a of entry.attachments) await this.releaseAttachment(a)
    this.emit()
    this.onLocalChange()
  }

  isReferenced(fileId: string): boolean {
    for (const e of [...this.entries.values(), ...this.held.values()]) {
      if (e.attachments.some((a) => a.fileId === fileId || derivedFileIds(a).includes(fileId))) {
        return true
      }
    }
    return false
  }

  /** Releases an attachment's file, its thumbnail and its viewing copy (see releaseFile). */
  async releaseAttachment(a: Attachment): Promise<void> {
    await this.releaseFile(a.fileId)
    for (const id of derivedFileIds(a)) await this.releaseFile(id)
  }

  /**
   * Deletes an attachment's file once no entry uses it (conflict copies share files). If some
   * entries are only known from the index we can't be sure, so the file is kept.
   */
  async releaseFile(fileId: string): Promise<void> {
    if (this.isReferenced(fileId) || this.summaries.size > 0) return
    await this.db.deleteUpload(fileId)
    await this.db.thumbs.delete(fileId)
    await this.db.deletes.put({ path: `files/${fileId}.vdf`, driveId: null, createdAt: Date.now() })
  }

  /**
   * Encrypts a JPEG preview as its own files/<id>.vdf, queues it for upload and keeps the
   * encrypted copy in IndexedDB so previews show offline. Returns its file id.
   */
  async addThumbnail(jpeg: Blob): Promise<string> {
    return this.addDerivedFile(jpeg, true)
  }

  /** Encrypts a viewing copy of a HEIC photo into the upload queue (not cached locally). */
  async addViewCopy(jpeg: Blob): Promise<string> {
    return this.addDerivedFile(jpeg, false)
  }

  /** A file made from an attachment (thumbnail, viewing copy): encrypted and queued. */
  private async addDerivedFile(jpeg: Blob, cacheLocally: boolean): Promise<string> {
    const fileId = randomId()
    const blob = await encryptToBlob(this.key, {
      id: fileId,
      kind: 'file',
      source: blobSource(jpeg),
    })
    if (cacheLocally) {
      await this.db.thumbs.put({ fileId, data: new Uint8Array(await blob.arrayBuffer()) })
    }
    await this.queueUpload(fileId, blob)
    return fileId
  }

  private async queueUpload(fileId: string, blob: Blob): Promise<void> {
    await this.db.addUpload(
      {
        fileId,
        size: blob.size,
        sessionUrl: null,
        sessionStartedAt: 0,
        uploaded: 0,
        attempts: 0,
        nextAttemptAt: 0,
        lastError: null,
        createdAt: Date.now(),
      },
      blob,
    )
    this.onLocalChange()
  }

  /** Decrypts a thumbnail container into a JPEG Blob. */
  /** Decrypts a thumbnail or a viewing copy (both JPEG). */
  async decryptThumbnail(fileId: string, encrypted: Blob): Promise<Blob> {
    return decryptToBlob(this.key, blobSource(encrypted), 'image/jpeg', {
      expectedId: fileId,
      expectedKind: 'file',
    })
  }

  /** Encrypts a file on this device into the upload queue. */
  async addAttachment(
    file: File,
    onProgress?: (done: number, total: number) => void,
  ): Promise<Attachment> {
    const fileId = randomId()
    const blob = await encryptToBlob(this.key, {
      id: fileId,
      kind: 'file',
      source: blobSource(file),
      onProgress,
    })
    await this.queueUpload(fileId, blob)
    return {
      fileId,
      name: file.name || 'file',
      mime: file.type || 'application/octet-stream',
      size: file.size,
    }
  }

  async decryptAttachment(
    attachment: Attachment,
    encrypted: Blob,
    onProgress?: (done: number, total: number) => void,
  ): Promise<Blob> {
    return decryptToBlob(
      this.key,
      blobSource(encrypted),
      blobType(attachment.mime, attachment.name),
      {
        expectedId: attachment.fileId,
        expectedKind: 'file',
        onProgress,
      },
    )
  }

  // --- used by the sync engine ---

  applyRemote(entry: Entry): void {
    this.entries.set(entry.id, entry)
    this.held.delete(entry.id)
    this.summaries.delete(entry.id)
    this.emit()
  }

  forget(id: string): void {
    this.entries.delete(id)
    this.held.delete(id)
    this.summaries.delete(id)
    this.emit()
  }

  changed(): void {
    this.emit()
  }

  async decryptIndex(data: Uint8Array): Promise<EntrySummary[]> {
    const plain = await decryptJson<unknown>(this.key, data, { expectedKind: 'index' })
    return parseIndex(plain).entries
  }
}
