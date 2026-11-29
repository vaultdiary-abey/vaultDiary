#!/usr/bin/env node
// Runs generate.ts or verify.ts against the web app's REAL crypto modules (src/crypto/*).
//
//   node tools/make-test-vectors/run.mjs generate <out-dir>
//   node tools/make-test-vectors/run.mjs verify <dir-written-by-the-ios-tests>
//
// The app's modules are TypeScript and import the BIP39 word list with Vite's `?raw` suffix, so
// they can't be imported by plain Node. esbuild (already a dev dependency) bundles the script
// together with the untouched app modules into one temporary ESM file, which Node then runs.
import { build } from 'esbuild'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const [command, target] = process.argv.slice(2)
if (!['generate', 'verify'].includes(command) || !target) {
  console.error('usage: run.mjs generate|verify <dir>')
  process.exit(2)
}

/** Vite's `import text from './file.txt?raw'`: the file's contents as a string. */
const rawPlugin = {
  name: 'raw',
  setup(b) {
    b.onResolve({ filter: /\?raw$/ }, (args) => ({
      path: resolve(args.resolveDir, args.path.replace(/\?raw$/, '')),
      namespace: 'raw',
    }))
    b.onLoad({ filter: /.*/, namespace: 'raw' }, (args) => ({
      contents: `export default ${JSON.stringify(readFileSync(args.path, 'utf8'))}`,
      loader: 'js',
    }))
  },
}

const result = await build({
  entryPoints: [join(here, `${command}.ts`)],
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  write: false,
  external: ['node:*'],
  plugins: [rawPlugin],
  logLevel: 'warning',
})

const dir = mkdtempSync(join(tmpdir(), 'vd-vectors-'))
const file = join(dir, `${command}.mjs`)
writeFileSync(file, result.outputFiles[0].text)
try {
  const mod = await import(pathToFileURL(file).href)
  await mod.main(resolve(target))
} finally {
  rmSync(dir, { recursive: true, force: true })
}
