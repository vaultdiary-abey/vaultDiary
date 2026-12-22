import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { readZip, ZipDamagedError, zipEntryBlob, ZipWriter } from '../src/lib/zip'

const MODIFIED = new Date(2026, 11, 23, 4, 30, 10)
// Files and offsets over 4 GB are checked in Chrome by e2e/large-copies.e2e.mjs: Node's Blob can't
// slice past 4 GB.

async function zipOf(count: number): Promise<Blob> {
  const zip = new ZipWriter()
  const one = new Blob(['x'])
  for (let i = 0; i < count; i++) await zip.add(`VaultDiary/entries/${i}.vde`, one, MODIFIED)
  return zip.finish()
}

async function tailOf(zip: Blob, length: number): Promise<DataView> {
  return new DataView(await zip.slice(zip.size - length).arrayBuffer())
}

describe('zip writer and reader', () => {
  it('writes a zip that fits the classic limits exactly as it did before ZIP64', async () => {
    const zip = new ZipWriter()
    await zip.add('VaultDiary/vault.json', new Blob(['{"v":1}']), MODIFIED)
    await zip.add('VaultDiary/files/é.vdf', new Blob([new Uint8Array(1000).fill(7)]), MODIFIED)
    const bytes = new Uint8Array(await zip.finish().arrayBuffer())
    // Made by the writer as it was before ZIP64 (web commit c4c3566).
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(
      'db284a8f269de846e8de23164ee5f2b944c61d24eda423458e108f9fe65bd6cb',
    )
  })

  it('switches to ZIP64 end records at 65,535 files and reads either side', async () => {
    for (const count of [65_534, 65_535, 70_000]) {
      const zip = await zipOf(count)
      const entries = await readZip(zip)
      expect(entries).toHaveLength(count)
      expect(entries[count - 1].path).toBe(`VaultDiary/entries/${count - 1}.vde`)
      expect(await (await zipEntryBlob(zip, entries[count - 1])).text()).toBe('x')

      const tail = await tailOf(zip, 98)
      const zip64 = count >= 65_535
      expect(tail.getUint32(0, true) === 0x06064b50).toBe(zip64)
      expect(tail.getUint32(56, true) === 0x07064b50).toBe(zip64)
      expect(tail.getUint16(76 + 10, true)).toBe(Math.min(count, 0xffff))
      // The values that do fit stay real.
      expect(tail.getUint32(76 + 16, true)).toBeLessThan(0xffffffff)
    }
  })

  it('reads a zip with exactly 65,535 files and no ZIP64 records', async () => {
    const zip = await zipOf(65_535)
    const classic = new Blob([zip.slice(0, zip.size - 98), zip.slice(zip.size - 22)])
    expect(await readZip(classic)).toHaveLength(65_535)
  })

  it('refuses a zip cut off anywhere', async () => {
    for (const zip of [await zipOf(3), await zipOf(65_535)]) {
      const cuts = [0, 1, 21, 22, 23, 41, 42, 97, 98, 99, 200, Math.floor(zip.size / 2)]
      for (const cut of cuts.filter((c) => c > 0 && c < zip.size)) {
        await expect(readZip(zip.slice(0, zip.size - cut))).rejects.toThrow(ZipDamagedError)
      }
    }
    await expect(readZip(new Blob([]))).rejects.toThrow(ZipDamagedError)
  })

  it('refuses damaged end records and file lists', async () => {
    const small = new Uint8Array(await (await zipOf(3)).arrayBuffer())
    const large = new Uint8Array(await (await zipOf(65_535)).arrayBuffer())
    const damage = (bytes: Uint8Array<ArrayBuffer>, fromEnd: number, value: number) => {
      const copy = bytes.slice()
      copy[copy.length - fromEnd] = value
      return readZip(new Blob([copy]))
    }
    await expect(damage(small, 12, 2)).rejects.toThrow(ZipDamagedError) // fewer files than listed
    await expect(damage(small, 12, 4)).rejects.toThrow(ZipDamagedError) // more files than listed
    await expect(damage(small, 10, 1)).rejects.toThrow(ZipDamagedError) // list length
    await expect(damage(small, 6, 1)).rejects.toThrow(ZipDamagedError) // list position
    await expect(damage(small, 30, 0xff)).resolves.toHaveLength(3) // only a letter of a name
    await expect(damage(large, 98, 0)).rejects.toThrow(ZipDamagedError) // ZIP64 end record
    await expect(damage(large, 42, 0)).rejects.toThrow(ZipDamagedError) // ZIP64 locator
    await expect(damage(large, 34, 0)).rejects.toThrow(ZipDamagedError) // where the record is
    await expect(damage(large, 66, 1)).rejects.toThrow(ZipDamagedError) // file count
  })
})
