// A guard around the Drive client (docs/HIDDEN_STORAGE.md): no request may touch a file id that
// this session didn't get from Drive's hidden app data folder. Ids are learned only from
// spaces=appDataFolder lists and from files this session created inside a known hidden folder.
// So a Drive id remembered from before the move (the old visible VaultDiary folder) can never be
// written to, deleted or read, even if one survived somewhere. (Resumable upload session URLs
// are not file ids: the ones saved before the move are cleared by clearStoredDriveIds.)
import type { About, DriveClient, DriveFile, ResumableStatus } from './types'

/** A request named a Drive file id that didn't come from the hidden app data folder. */
export class UnknownDriveIdError extends Error {
  constructor(what: string, id: string) {
    super(
      `Refused to ${what} a Google Drive file this session didn't find in hidden storage (${id}).`,
    )
    this.name = 'UnknownDriveIdError'
  }
}

export class HiddenOnlyDrive implements DriveClient {
  readonly inner: DriveClient
  private readonly known = new Set<string>()

  constructor(inner: DriveClient) {
    this.inner = inner
  }

  /** Whether `id` came from a hidden-storage list (or a create) in this session. */
  knows(id: string): boolean {
    return this.known.has(id)
  }

  /** Forget everything (sign-out, "Remove from this device"). */
  reset(): void {
    this.known.clear()
  }

  private learn<T extends DriveFile | DriveFile[]>(files: T): T {
    for (const f of Array.isArray(files) ? files : [files]) this.known.add(f.id)
    return files
  }

  private require(what: string, id: string): void {
    if (!this.known.has(id)) throw new UnknownDriveIdError(what, id)
  }

  about(): Promise<About> {
    return this.inner.about()
  }

  async findFolders(query: { appProperty?: [string, string]; name?: string }) {
    return this.learn(await this.inner.findFolders(query))
  }

  async createFolder(
    name: string,
    parentId: string | null,
    appProperties?: Record<string, string>,
  ) {
    // null: directly inside the hidden app data folder.
    if (parentId !== null) this.require('create a folder in', parentId)
    return this.learn(await this.inner.createFolder(name, parentId, appProperties))
  }

  async list(parentId: string) {
    this.require('list', parentId)
    return this.learn(await this.inner.list(parentId))
  }

  async findByName(parentId: string, name: string) {
    this.require('search', parentId)
    return this.learn(await this.inner.findByName(parentId, name))
  }

  async createFile(parentId: string, name: string, data: Blob) {
    this.require('create a file in', parentId)
    return this.learn(await this.inner.createFile(parentId, name, data))
  }

  async updateFile(fileId: string, data: Blob) {
    this.require('change', fileId)
    return this.learn(await this.inner.updateFile(fileId, data))
  }

  async download(fileId: string, onProgress?: (done: number, total: number) => void) {
    this.require('download', fileId)
    return this.inner.download(fileId, onProgress)
  }

  async downloadRange(fileId: string, start: number, end: number) {
    this.require('download', fileId)
    return this.inner.downloadRange(fileId, start, end)
  }

  async deleteFile(fileId: string) {
    this.require('delete', fileId)
    await this.inner.deleteFile(fileId)
    this.known.delete(fileId)
  }

  async startResumable(parentId: string, name: string, size: number) {
    this.require('upload into', parentId)
    return this.inner.startResumable(parentId, name, size)
  }

  private finished(status: ResumableStatus): ResumableStatus {
    if (status.done) this.learn(status.file)
    return status
  }

  async putSlice(
    sessionUrl: string,
    slice: Blob,
    start: number,
    total: number,
    onProgress?: (sentInSlice: number) => void,
  ) {
    return this.finished(await this.inner.putSlice(sessionUrl, slice, start, total, onProgress))
  }

  async queryResumable(sessionUrl: string, total: number) {
    return this.finished(await this.inner.queryResumable(sessionUrl, total))
  }
}
