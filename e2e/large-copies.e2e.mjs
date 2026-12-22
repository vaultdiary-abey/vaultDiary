// Encrypted copies past the classic zip limits, with real files in real Chrome:
//   npm run test:large      (not part of test:e2e: needs about 25 GB of free disk and some minutes)
// The app's zip writer makes a copy holding one file over 4 GB (with files after it, so past the
// 4 GB offset too) and one with 70,000 files. Python's zipfile and unzip check that they are
// standard zips, then recovery.html (offline) and recover.py open them.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  createReadStream,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
} from 'node:fs'
import { rmSync, statfsSync, statSync, writeFileSync, writeSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from 'esbuild'

const require = createRequire(import.meta.url)
const { chromium } = require(
  require.resolve('playwright', {
    paths: [process.cwd(), ...(process.env.NODE_PATH ?? '').split(':')],
  }),
)

const GIB = 1024 ** 3
const BIG = 4 * GIB + 12_345
const FIXTURE = 'tests/fixtures/sample-vault'
const secrets = JSON.parse(readFileSync(join(FIXTURE, 'secrets.json'), 'utf8'))

function assert(cond, msg) {
  if (!cond) throw new Error(`Assertion failed: ${msg}`)
  console.log(`  ✓ ${msg}`)
}

function walk(dir, base = dir, out = []) {
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n)
    if (statSync(p).isDirectory()) walk(p, base, out)
    else out.push(p.slice(base.length + 1))
  }
  return out
}

async function sha256(path) {
  const hash = createHash('sha256')
  for await (const part of createReadStream(path, { highWaterMark: 4 << 20 })) hash.update(part)
  return hash.digest('hex')
}

async function bundle(contents, options) {
  const rawText = {
    name: 'raw-text',
    setup(b) {
      b.onResolve({ filter: /\?raw$/ }, (a) => ({
        path: resolve(a.resolveDir, a.path.replace(/\?raw$/, '')),
        namespace: 'raw',
      }))
      b.onLoad({ filter: /.*/, namespace: 'raw' }, (a) => ({
        contents: readFileSync(a.path, 'utf8'),
        loader: 'text',
      }))
    },
  }
  await build({
    stdin: { contents, resolveDir: process.cwd(), loader: 'ts' },
    bundle: true,
    plugins: [rawText],
    logLevel: 'error',
    ...options,
  })
}

const work = mkdtempSync(join(tmpdir(), 'vd-large-'))
const disk = statfsSync(work)
if (disk.bavail * disk.bsize < 25 * GIB) {
  rmSync(work, { recursive: true })
  throw new Error('This test needs 25 GB of free disk space.')
}
// A normal profile: Chrome keeps big Blobs on disk there, but only in memory in a private window.
const context = await chromium.launchPersistentContext(join(work, 'profile'), {
  acceptDownloads: true,
  offline: true,
})
try {
  console.log('An encrypted file over 4 GB')
  const nodeCode = join(work, 'node.mjs')
  await bundle(
    `export { encryptContainer, importMasterKey } from './src/crypto/container'
     export { parseVault, unwrapWithPassphrase } from './src/crypto/vault'`,
    { format: 'esm', platform: 'node', outfile: nodeCode },
  )
  const app = await import(nodeCode)
  const vault = app.parseVault(readFileSync(join(FIXTURE, 'VaultDiary/vault.json'), 'utf8'))
  const mk = await app.importMasterKey(await app.unwrapWithPassphrase(vault, secrets.passphrase))
  const id = 'b16'.padEnd(32, '0')
  const bigVdf = join(work, `${id}.vdf`)
  const plainHash = createHash('sha256')
  const source = {
    size: BIG,
    // Different everywhere, so a part read from the wrong place would be noticed.
    read: async (offset, length) => {
      const out = Buffer.alloc(length, 0x5a)
      for (let i = 0; i + 8 <= length; i += 4096) out.writeDoubleLE(offset + i, i)
      plainHash.update(out)
      return new Uint8Array(out)
    },
  }
  const fd = openSync(bigVdf, 'w')
  for await (const part of app.encryptContainer(mk, { id, kind: 'file', source }))
    writeSync(fd, part)
  closeSync(fd)
  const wantHash = plainHash.digest('hex')
  assert(statSync(bigVdf).size > 4 * GIB, `${statSync(bigVdf).size} bytes`)

  console.log("The app's zip writer, in Chrome")
  const zipCode = join(work, 'zip.js')
  await bundle(`export * from './src/lib/zip'`, {
    format: 'iife',
    globalName: 'zipLib',
    outfile: zipCode,
  })
  const writerHtml = join(work, 'writer.html')
  writeFileSync(writerHtml, '<input id="files" type="file" multiple><script src="zip.js"></script>')
  const writer = await context.newPage()
  await writer.goto(`file://${writerHtml}`)
  const fixture = walk(join(FIXTURE, 'VaultDiary'))
  // The big file goes in first, so everything else starts past 4 GB.
  const paths = [`files/${id}.vdf`, ...fixture]
  await writer
    .locator('#files')
    .setInputFiles([bigVdf, ...fixture.map((p) => join(FIXTURE, 'VaultDiary', p))])
  const save = async (name, extra) => {
    const [dl] = await Promise.all([
      writer.waitForEvent('download', { timeout: 300_000 }),
      writer.evaluate(
        async ({ name, paths, extra }) => {
          const files = [...document.getElementById('files').files]
          const zip = new globalThis.zipLib.ZipWriter()
          for (let i = extra ? 1 : 0; i < files.length; i++) {
            await zip.add(`VaultDiary/${paths[i]}`, files[i])
          }
          for (let i = 0; i < extra; i++) await zip.add(`VaultDiary/extra/${i}`, new Blob(['x']))
          const a = document.createElement('a')
          a.href = URL.createObjectURL(zip.finish())
          a.download = name
          a.click()
        },
        { name, paths, extra },
      ),
    ])
    const path = join(work, name)
    await dl.saveAs(path)
    await dl.delete()
    return path
  }
  const copies = [
    { path: await save('large.zip', 0), files: paths.length, big: true },
    { path: await save('many.zip', 70_000), files: fixture.length + 70_000, big: false },
  ]
  await writer.close()
  rmSync(bigVdf)

  const expected = walk(join(FIXTURE, 'expected'))
  for (const copy of copies) {
    console.log(`${copy.path.split('/').pop()}: ${statSync(copy.path).size} bytes`)
    const count = execFileSync('python3', [
      '-c',
      'import sys,zipfile\nz=zipfile.ZipFile(sys.argv[1])\nassert z.testzip() is None\nprint(len(z.infolist()))',
      copy.path,
    ])
    assert(Number(count) === copy.files, `Python's zipfile checks all ${copy.files} files`)
    if (copy.big) {
      // [version needed, extra field length]: the big file has its two sizes, the rest an offset.
      const fields = execFileSync('python3', [
        '-c',
        'import sys,zipfile,json\nprint(json.dumps([[i.extract_version,len(i.extra)] for i in zipfile.ZipFile(sys.argv[1]).infolist()]))',
        copy.path,
      ])
      const [first, ...rest] = JSON.parse(fields.toString())
      assert(
        String(first) === '45,20' && rest.every((f) => String(f) === '45,12'),
        'ZIP64 fields hold only the values that do not fit',
      )
    }
    execFileSync('unzip', ['-tqq', copy.path], { stdio: 'pipe' })
    assert(true, 'unzip checks it too')

    const page = await context.newPage()
    const errors = []
    page.on('pageerror', (e) => errors.push(e.message))
    // RECOVERY_HTML=… checks another copy, e.g. an older recovery.html (it can't save everything).
    await page.goto(`file://${resolve(process.env.RECOVERY_HTML ?? 'recovery/recovery.html')}`)
    await page.locator('#pick-zip').setInputFiles(copy.path)
    await page.getByText('vault.json: found').waitFor({ timeout: 300_000 })
    await page.locator('#passphrase').fill(secrets.passphrase)
    await page.getByRole('button', { name: 'Decrypt' }).click()
    await page.locator('#status', { hasText: /^Done/ }).waitFor({ timeout: 300_000 })
    const status = await page.locator('#status').innerText()
    assert(status === 'Done. Everything decrypted.', `recovery.html: ${status}`)
    const [dl] = await Promise.all([
      page.waitForEvent('download', { timeout: 300_000 }),
      page.getByRole('button', { name: 'Download everything (.zip)' }).click(),
    ])
    const saved = join(work, 'recovered.zip')
    await dl.saveAs(saved)
    await dl.delete()
    await page.close()
    const out = join(work, 'out')
    execFileSync('unzip', ['-q', saved, '-d', out])
    rmSync(saved)
    const root = join(out, 'VaultDiary-recovered')
    const want = copy.big
      ? [...expected, `files/${id.slice(0, 8)}-unreferenced.bin`].sort()
      : expected
    assert(
      JSON.stringify(walk(root).sort()) === JSON.stringify([...want].sort()),
      `"Download everything" saves all ${want.length} files`,
    )
    for (const p of expected) {
      if (!readFileSync(join(root, p)).equals(readFileSync(join(FIXTURE, 'expected', p)))) {
        throw new Error(`Mismatch in ${p}`)
      }
    }
    if (copy.big) {
      const got = await sha256(join(root, `files/${id.slice(0, 8)}-unreferenced.bin`))
      assert(got === wantHash, 'the file over 4 GB is byte-identical')
    }
    assert(errors.length === 0, `no page errors (${errors.join(' | ')})`)
    rmSync(out, { recursive: true })

    execFileSync('python3', ['recovery/recover.py', copy.path, '-o', out], {
      env: { ...process.env, VAULTDIARY_PASSPHRASE: secrets.passphrase },
      stdio: 'pipe',
    }) // exits non-zero on any problem
    if (copy.big) {
      const got = await sha256(join(out, `files/${id.slice(0, 8)}-unreferenced.bin`))
      assert(got === wantHash, 'recover.py: the file over 4 GB is byte-identical')
    } else {
      assert(walk(out).length === expected.length, 'recover.py opens it')
    }
    rmSync(out, { recursive: true })
  }
  console.log('\nLarge copies: all good.')
} finally {
  await context.close()
  rmSync(work, { recursive: true, force: true })
}
