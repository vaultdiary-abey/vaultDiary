// Google Drive REST v3 over fetch. Scope: drive.appdata. Everything lives in Drive's hidden app
// data folder (docs/HIDDEN_STORAGE.md): every list passes spaces=appDataFolder, the top folder is
// created with parents ["appDataFolder"], and deletes are permanent (files.delete).
import { SharedBackoff, Slots, type BackoffOptions } from './throttle'
import {
  AuthError,
  DriveError,
  FOLDER_MIME,
  HIDDEN_SPACE,
  OfflineError,
  type About,
  type DriveClient,
  type DriveFile,
  type ResumableStatus,
} from './types'

const API = 'https://www.googleapis.com/drive/v3'
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3'
const FIELDS = 'id,name,mimeType,size,md5Checksum,modifiedTime,parents,appProperties'
/** Attempts per request when Drive answers with a rate limit (429, 403 rate limit) or 5xx. */
const MAX_ATTEMPTS = 6
const RATE_LIMIT_REASONS = new Set(['rateLimitExceeded', 'userRateLimitExceeded'])

/**
 * Every request has a deadline: a request that never settles (iOS Safari sometimes leaves one
 * hanging after the app was in the background) would otherwise stall sync or the upload queue
 * until the app restarts. Uploads and downloads are cut off only when no bytes move for a while.
 */
const REQUEST_TIMEOUT = 45_000
const STALL_TIMEOUT = 60_000

const timedOut = () => new OfflineError('Google Drive did not answer in time.')

interface RawFile {
  id: string
  name: string
  size?: string
  md5Checksum?: string
  modifiedTime: string
  mimeType: string
  appProperties?: Record<string, string>
}

function toFile(raw: RawFile): DriveFile {
  return {
    id: raw.id,
    name: raw.name,
    size: raw.size ? Number(raw.size) : 0,
    md5: raw.md5Checksum ?? null,
    modifiedTime: raw.modifiedTime,
    mimeType: raw.mimeType,
    appProperties: raw.appProperties,
  }
}

/** Methods that are safe to send twice (a 5xx may hide a request that went through). */
function idempotent(init: RequestInit): boolean {
  const method = (init.method ?? 'GET').toUpperCase()
  return method === 'GET' || method === 'PUT' || method === 'PATCH' || method === 'DELETE'
}

/** Drive's error reason (e.g. "rateLimitExceeded") from an error response, read from a copy. */
async function errorReason(res: Response): Promise<string | null> {
  try {
    const body = (await res.clone().json()) as {
      error?: { errors?: { reason?: string }[]; status?: string }
    }
    return body.error?.errors?.[0]?.reason ?? null
  } catch {
    return null
  }
}

function quote(value: string): string {
  return `'${value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`
}

export interface HttpDriveOptions {
  /** Shared rate-limit backoff (tests pass a fake clock). */
  backoff?: BackoffOptions
  /** Most requests at once (default 4). */
  parallel?: number
}

export class HttpDrive implements DriveClient {
  private readonly getToken: () => string | null
  private readonly onAuthExpired: () => void
  /** At most four Drive requests at once, shared by sync, uploads, backups and streaming. */
  readonly slots: Slots
  /** One backoff for every request: a rate limit anywhere slows everything down. */
  readonly backoff: SharedBackoff

  constructor(
    getToken: () => string | null,
    onAuthExpired: () => void,
    options: HttpDriveOptions = {},
  ) {
    this.getToken = getToken
    this.onAuthExpired = onAuthExpired
    this.slots = new Slots(options.parallel)
    this.backoff = new SharedBackoff(options.backoff)
  }

  /**
   * One request, retried with the shared backoff while Drive answers with a rate limit (429,
   * 403 rateLimitExceeded / userRateLimitExceeded) or, for requests that are safe to repeat, a
   * server error. Other answers (including the last failed attempt) go back to the caller.
   */
  private async request(
    url: string,
    init: RequestInit = {},
    timeout = REQUEST_TIMEOUT,
  ): Promise<Response> {
    for (let attempt = 1; ; attempt++) {
      await this.backoff.wait()
      const res = await this.send(url, init, timeout)
      const retry =
        res.status === 429 ||
        (res.status === 403 && RATE_LIMIT_REASONS.has((await errorReason(res)) ?? '')) ||
        (res.status >= 500 && idempotent(init))
      if (!retry) {
        if (res.ok) this.backoff.ok()
        return res
      }
      this.backoff.strike()
      if (attempt >= MAX_ATTEMPTS) return res
      void res.body?.cancel().catch(() => {})
    }
  }

  private async send(url: string, init: RequestInit, timeout: number): Promise<Response> {
    const token = this.getToken()
    if (!token) throw new AuthError()
    let res: Response
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeout)
    try {
      res = await fetch(url, {
        ...init,
        headers: { ...(init.headers as Record<string, string>), Authorization: `Bearer ${token}` },
        cache: 'no-store',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
      })
    } catch {
      throw controller.signal.aborted ? timedOut() : new OfflineError()
    } finally {
      clearTimeout(timer)
    }
    if (res.status === 401) {
      this.onAuthExpired()
      throw new AuthError()
    }
    return res
  }

  private async json<T>(url: string, init: RequestInit = {}, timeout?: number): Promise<T> {
    const res = await this.request(url, init, timeout)
    if (!res.ok) throw await this.error(res)
    return (await res.json()) as T
  }

  private async error(res: Response): Promise<DriveError> {
    let message = `Google Drive error ${res.status}`
    let reason: string | null = null
    try {
      const body = (await res.json()) as {
        error?: { message?: string; errors?: { reason?: string }[] }
      }
      if (body.error?.message) message += `: ${body.error.message}`
      reason = body.error?.errors?.[0]?.reason ?? null
    } catch {
      // not JSON
    }
    const error = new DriveError(res.status, message)
    error.reason = reason
    return error
  }

  about(): Promise<About> {
    return this.slots.run(() => this.aboutNow())
  }

  private async aboutNow(): Promise<About> {
    const r = await this.json<{
      user?: { emailAddress?: string; displayName?: string }
      storageQuota?: { usage?: string; limit?: string }
    }>(`${API}/about?fields=user(emailAddress,displayName),storageQuota(usage,limit)`)
    return {
      email: r.user?.emailAddress ?? null,
      name: r.user?.displayName ?? null,
      usage: r.storageQuota?.usage ? Number(r.storageQuota.usage) : null,
      limit: r.storageQuota?.limit ? Number(r.storageQuota.limit) : null,
    }
  }

  /** Every list goes through here: always spaces=appDataFolder, every page. */
  private query(q: string): Promise<DriveFile[]> {
    return this.slots.run(() => this.queryNow(q))
  }

  private async queryNow(q: string): Promise<DriveFile[]> {
    const out: DriveFile[] = []
    let pageToken: string | undefined
    do {
      const params = new URLSearchParams({
        q,
        spaces: HIDDEN_SPACE,
        pageSize: '1000',
        orderBy: 'createdTime',
        fields: `nextPageToken,files(${FIELDS})`,
      })
      if (pageToken) params.set('pageToken', pageToken)
      const r = await this.json<{ files: RawFile[]; nextPageToken?: string }>(
        `${API}/files?${params}`,
      )
      out.push(...r.files.map(toFile))
      pageToken = r.nextPageToken
    } while (pageToken)
    return out
  }

  findFolders(query: { appProperty?: [string, string]; name?: string }): Promise<DriveFile[]> {
    const parts = [`mimeType=${quote(FOLDER_MIME)}`, 'trashed=false']
    if (query.appProperty) {
      const [k, v] = query.appProperty
      parts.push(`appProperties has { key=${quote(k)} and value=${quote(v)} }`)
    }
    if (query.name) parts.push(`name=${quote(query.name)}`)
    return this.query(parts.join(' and '))
  }

  createFolder(
    name: string,
    parentId: string | null,
    appProperties?: Record<string, string>,
  ): Promise<DriveFile> {
    return this.slots.run(async () => {
      const raw = await this.json<RawFile>(`${API}/files?fields=${FIELDS}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          mimeType: FOLDER_MIME,
          // The top folder goes into the hidden app data folder; the rest inherit its space.
          parents: [parentId ?? HIDDEN_SPACE],
          appProperties,
        }),
      })
      return toFile(raw)
    })
  }

  list(parentId: string): Promise<DriveFile[]> {
    return this.query(`${quote(parentId)} in parents and trashed=false`)
  }

  findByName(parentId: string, name: string): Promise<DriveFile[]> {
    return this.query(`${quote(parentId)} in parents and name=${quote(name)} and trashed=false`)
  }

  createFile(parentId: string, name: string, data: Blob): Promise<DriveFile> {
    return this.slots.run(() => this.createFileNow(parentId, name, data))
  }

  private async createFileNow(parentId: string, name: string, data: Blob): Promise<DriveFile> {
    const boundary = `vd${crypto.randomUUID().replace(/-/g, '')}`
    const meta = JSON.stringify({ name, parents: [parentId], mimeType: 'application/octet-stream' })
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n`,
      `--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
      data,
      `\r\n--${boundary}--`,
    ])
    const raw = await this.json<RawFile>(
      `${UPLOAD}/files?uploadType=multipart&fields=${FIELDS}`,
      {
        method: 'POST',
        headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
        body,
      },
      120_000,
    )
    return toFile(raw)
  }

  updateFile(fileId: string, data: Blob): Promise<DriveFile> {
    return this.slots.run(async () => {
      const raw = await this.json<RawFile>(
        `${UPLOAD}/files/${encodeURIComponent(fileId)}?uploadType=media&fields=${FIELDS}`,
        { method: 'PATCH', headers: { 'Content-Type': 'application/octet-stream' }, body: data },
        120_000,
      )
      return toFile(raw)
    })
  }

  download(fileId: string, onProgress?: (done: number, total: number) => void): Promise<Blob> {
    return this.slots.run(() => this.downloadNow(fileId, onProgress))
  }

  private async downloadNow(
    fileId: string,
    onProgress?: (done: number, total: number) => void,
  ): Promise<Blob> {
    const res = await this.request(
      `${API}/files/${encodeURIComponent(fileId)}?alt=media`,
      {},
      60_000,
    )
    if (!res.ok) throw await this.error(res)
    const total = Number(res.headers.get('Content-Length') ?? 0)
    if (!res.body || !onProgress) return res.blob()
    const reader = res.body.getReader()
    const parts: BlobPart[] = []
    let done = 0
    const read = () =>
      new Promise<ReadableStreamReadResult<Uint8Array<ArrayBuffer>>>((resolve, reject) => {
        const timer = setTimeout(() => {
          void reader.cancel().catch(() => {})
          reject(timedOut())
        }, STALL_TIMEOUT)
        reader.read().then(
          (r) => {
            clearTimeout(timer)
            resolve(r)
          },
          (e) => {
            clearTimeout(timer)
            reject(e)
          },
        )
      })
    try {
      for (;;) {
        const { value, done: finished } = await read()
        if (finished) break
        parts.push(value)
        done += value.length
        onProgress(done, total)
      }
    } catch (e) {
      if (e instanceof OfflineError) throw e
      throw new OfflineError('The download was interrupted.')
    }
    return new Blob(parts)
  }

  downloadRange(fileId: string, start: number, end: number): Promise<Uint8Array<ArrayBuffer>> {
    return this.slots.run(() => this.downloadRangeNow(fileId, start, end))
  }

  private async downloadRangeNow(fileId: string, start: number, end: number) {
    const res = await this.request(
      `${API}/files/${encodeURIComponent(fileId)}?alt=media`,
      { headers: { Range: `bytes=${start}-${end}` } },
      60_000,
    )
    if (!res.ok) throw await this.error(res)
    if (res.status !== 206) {
      // Drive ignored the Range header and is sending the whole file: don't download it all.
      void res.body?.cancel().catch(() => {})
      throw new DriveError(0, 'Google Drive does not allow partial downloads right now.')
    }
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.length !== end - start + 1) {
      throw new OfflineError('Google Drive sent an incomplete answer; trying again.')
    }
    return bytes
  }

  /**
   * files.delete: permanent. Files in the hidden app data folder can't be trashed (PATCH
   * trashed=true fails with notSupportedForAppDataFolderFiles). Already gone (404) is fine.
   */
  deleteFile(fileId: string): Promise<void> {
    return this.slots.run(async () => {
      const res = await this.request(`${API}/files/${encodeURIComponent(fileId)}`, {
        method: 'DELETE',
      })
      if (!res.ok && res.status !== 404) throw await this.error(res)
    })
  }

  startResumable(parentId: string, name: string, size: number): Promise<string> {
    return this.slots.run(() => this.startResumableNow(parentId, name, size))
  }

  private async startResumableNow(parentId: string, name: string, size: number): Promise<string> {
    const res = await this.request(`${UPLOAD}/files?uploadType=resumable&fields=${FIELDS}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json; charset=UTF-8',
        'X-Upload-Content-Type': 'application/octet-stream',
        'X-Upload-Content-Length': String(size),
      },
      body: JSON.stringify({ name, parents: [parentId], mimeType: 'application/octet-stream' }),
    })
    if (!res.ok) throw await this.error(res)
    const location = res.headers.get('Location')
    if (!location) throw new DriveError(0, 'Drive did not return an upload session.')
    return location
  }

  private async resumableResult(res: Response, fallbackOffset: number): Promise<ResumableStatus> {
    if (res.status === 200 || res.status === 201) {
      return { done: true, file: toFile((await res.json()) as RawFile) }
    }
    if (res.status === 308) {
      const range = res.headers.get('Range')
      const match = range && /bytes=0-(\d+)/.exec(range)
      return { done: false, nextOffset: match ? Number(match[1]) + 1 : fallbackOffset }
    }
    throw await this.error(res)
  }

  /**
   * One slice of a resumable upload. XMLHttpRequest instead of fetch: it reports upload progress,
   * so a stalled upload is noticed (no bytes sent for STALL_TIMEOUT) and the UI can show
   * progress within the slice.
   */
  putSlice(
    sessionUrl: string,
    slice: Blob,
    start: number,
    total: number,
    onProgress?: (sentInSlice: number) => void,
  ): Promise<ResumableStatus> {
    return this.slots.run(async () => {
      await this.backoff.wait()
      try {
        const status = await this.putSliceNow(sessionUrl, slice, start, total, onProgress)
        this.backoff.ok()
        return status
      } catch (e) {
        // The upload queue retries the slice; meanwhile every other request slows down too.
        if (e instanceof DriveError && (e.status === 429 || e.status >= 500)) this.backoff.strike()
        if (e instanceof DriveError && e.status === 403 && RATE_LIMIT_REASONS.has(e.reason ?? '')) {
          this.backoff.strike()
        }
        throw e
      }
    })
  }

  private putSliceNow(
    sessionUrl: string,
    slice: Blob,
    start: number,
    total: number,
    onProgress?: (sentInSlice: number) => void,
  ): Promise<ResumableStatus> {
    const token = this.getToken()
    if (!token) return Promise.reject(new AuthError())
    const end = start + slice.size - 1
    return new Promise((resolve, reject) => {
      const xhr = new XMLHttpRequest()
      let stall: ReturnType<typeof setTimeout>
      const arm = () => {
        clearTimeout(stall)
        stall = setTimeout(() => {
          xhr.abort()
          reject(timedOut())
        }, STALL_TIMEOUT)
      }
      xhr.open('PUT', sessionUrl)
      xhr.setRequestHeader('Authorization', `Bearer ${token}`)
      xhr.setRequestHeader('Content-Range', `bytes ${start}-${end}/${total}`)
      xhr.upload.onprogress = (e) => {
        arm()
        onProgress?.(e.loaded)
      }
      xhr.onerror = () => {
        clearTimeout(stall)
        reject(new OfflineError())
      }
      xhr.onload = () => {
        clearTimeout(stall)
        if (xhr.status === 401) {
          this.onAuthExpired()
          reject(new AuthError())
          return
        }
        const headers = new Headers()
        const range = xhr.getResponseHeader('Range')
        if (range) headers.set('Range', range)
        const res = new Response(xhr.status === 308 ? null : xhr.responseText, {
          status: xhr.status,
          headers,
        })
        this.resumableResult(res, end + 1).then(resolve, reject)
      }
      arm()
      xhr.send(slice)
    })
  }

  queryResumable(sessionUrl: string, total: number): Promise<ResumableStatus> {
    return this.slots.run(async () => {
      const res = await this.request(sessionUrl, {
        method: 'PUT',
        headers: { 'Content-Range': `bytes */${total}` },
      })
      return this.resumableResult(res, 0)
    })
  }
}
