// Minimal ZIP support (no compression library needed):
//  - ZipWriter: "store" method only (our files are ciphertext and don't compress). ZIP64 fields are
//    written only for values that don't fit a classic zip (FORMAT.md §6), so every smaller zip is
//    the same, byte for byte, as before ZIP64 was added. The iPhone app writes the same records.
//  - readZip: stored and deflated entries (Drive's "Download folder" zips use deflate), with and
//    without ZIP64. A zip whose end record or file list is missing or damaged is refused.

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    table[n] = c >>> 0
  }
  return table
})()

export function crc32(data: Uint8Array, previous = 0): number {
  let crc = ~previous >>> 0
  for (let i = 0; i < data.length; i++) crc = CRC_TABLE[(crc ^ data[i]) & 0xff] ^ (crc >>> 8)
  return ~crc >>> 0
}

async function crc32Blob(blob: Blob): Promise<number> {
  let crc = 0
  const step = 4 * 1024 * 1024
  for (let offset = 0; offset < blob.size; offset += step) {
    crc = crc32(new Uint8Array(await blob.slice(offset, offset + step).arrayBuffer()), crc)
  }
  return crc
}

function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear())
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  }
}

/** In a 32-bit or 16-bit field: "the real value is in the ZIP64 field". Values from here on don't fit. */
const MAX32 = 0xffffffff
const MAX16 = 0xffff
const VERSION = 20
const VERSION_ZIP64 = 45

/** A ZIP64 extra field (id 0x0001) holding the given values, or nothing if there are none. */
function zip64Extra(values: number[]): Uint8Array<ArrayBuffer> {
  if (!values.length) return new Uint8Array(0)
  const extra = new Uint8Array(4 + 8 * values.length)
  const v = new DataView(extra.buffer)
  v.setUint16(0, 0x0001, true)
  v.setUint16(2, 8 * values.length, true)
  values.forEach((n, i) => v.setBigUint64(4 + 8 * i, BigInt(n), true))
  return extra
}

export class ZipWriter {
  private parts: BlobPart[] = []
  private central: Uint8Array<ArrayBuffer>[] = []
  private offset = 0
  private count = 0
  private encoder = new TextEncoder()

  async add(path: string, data: Blob, modified: Date = new Date()): Promise<void> {
    const name = this.encoder.encode(path)
    const crc = await crc32Blob(data)
    const size = data.size
    const { time, date } = dosDateTime(modified)
    const bigSize = size >= MAX32
    const bigOffset = this.offset >= MAX32

    const localExtra = zip64Extra(bigSize ? [size, size] : [])
    const local = new Uint8Array(30 + name.length + localExtra.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, bigSize ? VERSION_ZIP64 : VERSION, true) // version needed
    lv.setUint16(6, 0x0800, true) // UTF-8 names
    lv.setUint16(8, 0, true) // stored
    lv.setUint16(10, time, true)
    lv.setUint16(12, date, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, Math.min(size, MAX32), true)
    lv.setUint32(22, Math.min(size, MAX32), true)
    lv.setUint16(26, name.length, true)
    lv.setUint16(28, localExtra.length, true)
    local.set(name, 30)
    local.set(localExtra, 30 + name.length)

    const cdExtra = zip64Extra([
      ...(bigSize ? [size, size] : []),
      ...(bigOffset ? [this.offset] : []),
    ])
    const version = bigSize || bigOffset ? VERSION_ZIP64 : VERSION
    const cd = new Uint8Array(46 + name.length + cdExtra.length)
    const cv = new DataView(cd.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, version, true) // version made by
    cv.setUint16(6, version, true) // version needed
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, time, true)
    cv.setUint16(14, date, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, Math.min(size, MAX32), true)
    cv.setUint32(24, Math.min(size, MAX32), true)
    cv.setUint16(28, name.length, true)
    cv.setUint16(30, cdExtra.length, true)
    cv.setUint32(42, Math.min(this.offset, MAX32), true)
    cd.set(name, 46)
    cd.set(cdExtra, 46 + name.length)

    this.parts.push(local, data)
    this.central.push(cd)
    this.offset += local.length + size
    this.count++
  }

  finish(): Blob {
    const cdSize = this.central.reduce((n, c) => n + c.length, 0)
    const tail: Uint8Array<ArrayBuffer>[] = []
    if (this.count >= MAX16 || cdSize >= MAX32 || this.offset >= MAX32) {
      const record = new Uint8Array(56)
      const rv = new DataView(record.buffer)
      rv.setUint32(0, 0x06064b50, true)
      rv.setBigUint64(4, 44n, true) // size of the rest of this record
      rv.setUint16(12, VERSION_ZIP64, true) // version made by
      rv.setUint16(14, VERSION_ZIP64, true) // version needed
      rv.setBigUint64(24, BigInt(this.count), true)
      rv.setBigUint64(32, BigInt(this.count), true)
      rv.setBigUint64(40, BigInt(cdSize), true)
      rv.setBigUint64(48, BigInt(this.offset), true)
      const locator = new Uint8Array(20)
      const kv = new DataView(locator.buffer)
      kv.setUint32(0, 0x07064b50, true)
      kv.setBigUint64(8, BigInt(this.offset + cdSize), true)
      kv.setUint32(16, 1, true) // number of disks
      tail.push(record, locator)
    }
    const end = new Uint8Array(22)
    const ev = new DataView(end.buffer)
    ev.setUint32(0, 0x06054b50, true)
    ev.setUint16(8, Math.min(this.count, MAX16), true)
    ev.setUint16(10, Math.min(this.count, MAX16), true)
    ev.setUint32(12, Math.min(cdSize, MAX32), true)
    ev.setUint32(16, Math.min(this.offset, MAX32), true)
    tail.push(end)
    return new Blob([...this.parts, ...this.central, ...tail], { type: 'application/zip' })
  }
}

/** The zip can't be read: it is cut off, damaged, or not a zip at all. */
export class ZipDamagedError extends Error {
  constructor(detail: string, options?: ErrorOptions) {
    super(`This zip is damaged or incomplete (${detail}).`, options)
    this.name = 'ZipDamagedError'
  }
}

export interface ZipEntryInfo {
  path: string
  method: number
  compressedSize: number
  size: number
  localHeaderOffset: number
}

async function read(blob: Blob, offset: number, length: number): Promise<DataView> {
  if (offset < 0 || offset + length > blob.size) throw new ZipDamagedError('it ends too early')
  const buf = await blob.slice(offset, offset + length).arrayBuffer()
  if (buf.byteLength !== length) throw new ZipDamagedError('it ends too early')
  return new DataView(buf)
}

function u64(v: DataView, at: number): number {
  const n = v.getBigUint64(at, true)
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw new ZipDamagedError('impossible size')
  return Number(n)
}

export async function readZip(blob: Blob): Promise<ZipEntryInfo[]> {
  const tailLength = Math.min(blob.size, 22 + 65535)
  const tail = await read(blob, blob.size - tailLength, tailLength)
  let eocd = -1
  for (let i = tailLength - 22; i >= 0; i--) {
    if (tail.getUint32(i, true) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new ZipDamagedError('its end is missing')
  let count = tail.getUint16(eocd + 10, true)
  let cdSize = tail.getUint32(eocd + 12, true)
  let cdOffset = tail.getUint32(eocd + 16, true)
  /** Where the end records start; the file list must end before it. */
  let endAt = blob.size - tailLength + eocd
  if (count === MAX16 || cdSize === MAX32 || cdOffset === MAX32) {
    const locator = endAt >= 20 ? await read(blob, endAt - 20, 20) : null
    if (locator?.getUint32(0, true) === 0x07064b50) {
      const recordAt = u64(locator, 8)
      const z = await read(blob, recordAt, 56)
      if (z.getUint32(0, true) !== 0x06064b50) throw new ZipDamagedError('bad ZIP64 end record')
      count = u64(z, 32)
      cdSize = u64(z, 40)
      cdOffset = u64(z, 48)
      endAt = recordAt
    } else if (cdOffset + cdSize !== endAt) {
      throw new ZipDamagedError('its ZIP64 end record is missing')
    }
    // Otherwise it is a classic zip with exactly 65,535 files: the file list runs right up to the
    // end record, so no ZIP64 records are missing.
  }
  if (cdOffset + cdSize > endAt) throw new ZipDamagedError('its file list is cut off')
  const cd = await read(blob, cdOffset, cdSize)
  try {
    return parseFileList(cd, count, cdOffset)
  } catch (e) {
    // Reading past the end of the list: a length in it is wrong.
    if (e instanceof RangeError) throw new ZipDamagedError('bad file list', { cause: e })
    throw e
  }
}

function parseFileList(cd: DataView, count: number, cdOffset: number): ZipEntryInfo[] {
  const decoder = new TextDecoder()
  const entries: ZipEntryInfo[] = []
  let p = 0
  for (let i = 0; i < count; i++) {
    if (cd.getUint32(p, true) !== 0x02014b50) throw new ZipDamagedError('bad file list')
    const flags = cd.getUint16(p + 8, true)
    const method = cd.getUint16(p + 10, true)
    let compressedSize = cd.getUint32(p + 20, true)
    let size = cd.getUint32(p + 24, true)
    const nameLength = cd.getUint16(p + 28, true)
    const extraLength = cd.getUint16(p + 30, true)
    const commentLength = cd.getUint16(p + 32, true)
    let localHeaderOffset = cd.getUint32(p + 42, true)
    const path = decoder.decode(new Uint8Array(cd.buffer, cd.byteOffset + p + 46, nameLength))
    let e = p + 46 + nameLength
    const extraEnd = e + extraLength
    while (e + 4 <= extraEnd) {
      const id = cd.getUint16(e, true)
      const len = cd.getUint16(e + 2, true)
      if (id === 0x0001) {
        // Only the values that didn't fit, in this order.
        const fieldEnd = Math.min(e + 4 + len, extraEnd)
        let q = e + 4
        const next = () => {
          if (q + 8 > fieldEnd) throw new ZipDamagedError('bad ZIP64 field in the file list')
          q += 8
          return u64(cd, q - 8)
        }
        if (size === MAX32) size = next()
        if (compressedSize === MAX32) compressedSize = next()
        if (localHeaderOffset === MAX32) localHeaderOffset = next()
      }
      e += 4 + len
    }
    p = extraEnd + commentLength
    if (localHeaderOffset + 30 + compressedSize > cdOffset) {
      throw new ZipDamagedError(`${path} lies outside the zip`)
    }
    if (path.endsWith('/')) continue
    if (flags & 1) throw new Error(`Zip entry ${path} is password-protected.`)
    entries.push({ path, method, compressedSize, size, localHeaderOffset })
  }
  if (p !== cd.byteLength) throw new ZipDamagedError('its file list has the wrong length')
  return entries
}

export async function zipEntryBlob(zip: Blob, entry: ZipEntryInfo): Promise<Blob> {
  const local = await read(zip, entry.localHeaderOffset, 30)
  if (local.getUint32(0, true) !== 0x04034b50)
    throw new ZipDamagedError(`bad header: ${entry.path}`)
  const start = entry.localHeaderOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true)
  const raw = zip.slice(start, start + entry.compressedSize)
  if (entry.method === 0) return raw
  if (entry.method === 8) {
    const stream = raw.stream().pipeThrough(new DecompressionStream('deflate-raw'))
    return new Response(stream).blob()
  }
  throw new Error(`Zip entry ${entry.path} uses unsupported compression method ${entry.method}.`)
}
