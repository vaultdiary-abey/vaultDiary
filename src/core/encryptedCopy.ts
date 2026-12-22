// The encrypted copy (Settings → Copies and export): a .zip of the vault as it is stored in
// Drive, completed with what this device hasn't uploaded yet. Planned first, so files that are
// neither in Drive nor here (still on another device) are known before anything is downloaded.
import type { DriveClient } from '../drive/types'
import type { VaultLocation } from '../drive/vaultFolder'
import { readZip, ZipWriter } from '../lib/zip'
import { mediaKind } from '../media/kind'
import type { Attachment } from '../model/entry'
import type { VaultDB } from '../storage/db'
import type { VaultSession } from './session'

const ROOT = 'VaultDiary'

export type CopyItem = { path: string; size: number } & (
  | { from: 'drive'; id: string }
  /** Still waiting to upload from this device. */
  | { from: 'queue'; fileId: string }
  /** An entry changed here whose newest version hasn't reached Drive. */
  | { from: 'device'; data: Blob }
)

export interface CopyPlan {
  items: CopyItem[]
  bytes: number
  /** Attachments that are neither in Drive nor on this device. */
  missing: Attachment[]
  missingBytes: number
}

export async function planEncryptedCopy(deps: {
  drive: DriveClient
  db: VaultDB
  session: VaultSession
  location: VaultLocation
}): Promise<CopyPlan> {
  const { drive, db, session, location } = deps
  // The queue is read before Drive is listed: a file that finishes uploading in between is then
  // in both, never in neither.
  const queue = (await db.uploads.toArray()).map((u) => ({ fileId: u.fileId, size: u.size }))
  const unsynced = (await db.entries.where('dirty').equals(1).toArray()).filter((r) => !r.deleted)

  const items = new Map<string, CopyItem>()
  const groups: [string, string][] = [
    ['', location.rootId],
    ['entries/', location.entriesId],
    ['files/', location.filesId],
  ]
  for (const [prefix, folder] of groups) {
    for (const f of await drive.list(folder)) {
      if (f.mimeType.endsWith('.folder')) continue
      items.set(f.id, { from: 'drive', path: `${ROOT}/${prefix}${f.name}`, size: f.size, id: f.id })
    }
  }
  const paths = new Set([...items.values()].map((i) => i.path))
  for (const { fileId, size } of queue) {
    const path = `${ROOT}/files/${fileId}.vdf`
    if (paths.has(path)) continue
    items.set(path, { from: 'queue', path, size, fileId })
    paths.add(path)
  }
  for (const rec of unsynced) {
    const path = `${ROOT}/entries/${rec.id}.vde`
    for (const [key, item] of items) if (item.path === path) items.delete(key)
    const data = new Blob([new Uint8Array(rec.data)])
    items.set(path, { from: 'device', path, size: data.size, data })
  }

  const missing = new Map<string, Attachment>()
  for (const e of session.entries.values()) {
    for (const a of e.attachments) {
      if (!paths.has(`${ROOT}/files/${a.fileId}.vdf`)) missing.set(a.fileId, a)
    }
  }
  const list = [...items.values()]
  return {
    items: list,
    bytes: list.reduce((n, i) => n + i.size, 0),
    missing: [...missing.values()],
    missingBytes: [...missing.values()].reduce((n, a) => n + a.size, 0),
  }
}

/** Downloads what the plan lists (`parallel` files ahead) and zips it, in order. */
export async function buildEncryptedCopy(
  plan: CopyPlan,
  fetchItem: (item: CopyItem) => Promise<Blob>,
  parallel: number,
  onProgress: (done: number, total: number) => void,
): Promise<Blob> {
  const { items } = plan
  const zip = new ZipWriter()
  const sizes: number[] = []
  const pending: Promise<Blob>[] = []
  let next = 0
  let done = 0
  for (const item of items) {
    onProgress(done, items.length)
    while (next < items.length && pending.length < parallel) {
      const download = fetchItem(items[next++])
      download.catch(() => {}) // a failure is reported when its turn comes
      pending.push(download)
    }
    const blob = await pending.shift()!
    await zip.add(item.path, blob)
    sizes.push(blob.size)
    done++
  }
  onProgress(done, items.length)
  const copy = zip.finish()
  // Only a copy whose file list reads back complete is handed over and counts as the last one.
  const made = await readZip(copy)
  if (made.length !== sizes.length || made.some((e, i) => e.size !== sizes[i])) {
    throw new Error("The encrypted copy didn't come out complete. Please try again.")
  }
  return copy
}

/** "3 photos and 1 video", "2 files". */
export function describeFiles(files: readonly Attachment[]): string {
  const kinds = files.map((a) => mediaKind(a.mime, a.name))
  const photos = kinds.filter((k) => k === 'image').length
  const videos = kinds.filter((k) => k === 'video').length
  const count = (n: number, one: string) => (n ? `${n} ${one}${n === 1 ? '' : 's'}` : '')
  const parts = [
    count(photos, 'photo'),
    count(videos, 'video'),
    count(files.length - photos - videos, photos || videos ? 'other file' : 'file'),
  ].filter(Boolean)
  return parts.length > 1 ? `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}` : parts[0]
}
