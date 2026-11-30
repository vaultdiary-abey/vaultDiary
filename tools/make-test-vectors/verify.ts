// Checks, with the web app's real crypto code, everything the iOS app's tests wrote.
// Run through run.mjs: `node tools/make-test-vectors/run.mjs verify <dir>`.
//
// <dir>/ios-output.json (written by VaultKit's WebInteropExportTests) lists:
//   vaults      vault.json files made or rewritten on iOS, with the secrets that must open them
//   containers  .vde/.vdf/.vdi/.vds files encrypted on iOS, with their expected plaintext
//   tampered    containers iOS damaged on purpose; the web reader must reject each one
//   argon2id    KEKs iOS derived; the web derivation must agree
//   bip39       recovery words iOS encoded; the web decoder must return the same entropy
//   recovery    a whole vault folder written by iOS: the recovery tool's own code (recovery.html
//               bundles src/recovery/core.ts) must decrypt it to the expected Markdown and files
// Exits with status 1 if any check fails.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { collect, decryptAll, unlock } from '../../src/recovery/core'
import { lcgBytes } from './random'
import { fromBase64, fromHex, toHex, utf8 } from '../../src/crypto/bytes'
import { wordsToEntropy } from '../../src/crypto/bip39'
import { decryptBytes, importMasterKey, type FileKind } from '../../src/crypto/container'
import { parseEntry, parseIndex } from '../../src/model/entry'
import { parseLocation } from '../../src/model/location'
import { defaultSettings, liveTemplates, mergeSettings, parseSettings } from '../../src/model/settings'
import { passkeyWrappers, unwrapWithPasskey } from '../../src/crypto/passkey'
import {
  argon2Kek,
  parseVault,
  unwrapWithPassphrase,
  unwrapWithRecoveryWords,
  type Argon2Params,
} from '../../src/crypto/vault'

interface IosOutput {
  vaults: {
    name: string
    file: string
    passphrase: string
    recoveryWords: string[]
    mkHex: string
    passkeys: { slotId: string; prfOutputHex: string }[]
    /** vault.json this one was rewritten from: its other wrappers and fields must be kept. */
    rewrittenFrom?: string
    /** Wrapper types the rewrite was allowed to replace. */
    replacedWrapperTypes?: string[]
  }[]
  containers: {
    name: string
    file: string
    kind: FileKind
    id: string
    mkHex: string
    plaintextUtf8?: string
    plaintextHex?: string
    plaintextLcg?: { seed: number; size: number }
  }[]
  tampered: {
    name: string
    file: string
    kind: FileKind
    id: string
    mkHex: string
    expect: string
  }[]
  argon2id: { passphrase: string; salt: string; params: Argon2Params; kekHex: string }[]
  recovery?: {
    folder: string
    passphrase: string
    recoveryWords: string[]
    outputs: { path: string; utf8?: string; lcg?: { seed: number; size: number } }[]
  }
  bip39: { entropyHex: string; words: string[] }[]
}

let failures = 0
let passes = 0
function check(label: string, ok: boolean, detail = '') {
  if (ok) {
    passes++
    console.log(`  ok    ${label}`)
  } else {
    failures++
    console.log(`  FAIL  ${label}${detail ? `: ${detail}` : ''}`)
  }
}

async function attempt<T>(label: string, fn: () => Promise<T>): Promise<T | undefined> {
  try {
    return await fn()
  } catch (e) {
    check(label, false, `${(e as Error).name}: ${(e as Error).message}`)
    return undefined
  }
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`
  }
  return JSON.stringify(value)
}

export async function main(dir: string) {
  const out = JSON.parse(readFileSync(join(dir, 'ios-output.json'), 'utf8')) as IosOutput
  const read = (file: string) => new Uint8Array(readFileSync(join(dir, file)))

  console.log('vault.json written by iOS')
  for (const v of out.vaults) {
    const text = readFileSync(join(dir, v.file), 'utf8')
    const vault = await attempt(`${v.name}: parses`, async () => parseVault(text))
    if (!vault) continue
    const viaPass = await attempt(`${v.name}: passphrase`, () =>
      unwrapWithPassphrase(vault, v.passphrase),
    )
    if (viaPass) check(`${v.name}: passphrase opens it`, toHex(viaPass) === v.mkHex)
    const viaWords = await attempt(`${v.name}: recovery words`, () =>
      unwrapWithRecoveryWords(vault, v.recoveryWords),
    )
    if (viaWords) check(`${v.name}: recovery words open it`, toHex(viaWords) === v.mkHex)
    for (const p of v.passkeys) {
      const slot = passkeyWrappers(vault).find((w) => w.id === p.slotId)
      check(`${v.name}: passkey slot ${p.slotId.slice(0, 8)} is well-formed`, !!slot)
      if (!slot) continue
      const viaPasskey = await attempt(`${v.name}: passkey`, () =>
        unwrapWithPasskey(vault, slot, fromHex(p.prfOutputHex)),
      )
      if (viaPasskey) check(`${v.name}: passkey opens it`, toHex(viaPasskey) === v.mkHex)
    }
    if (v.rewrittenFrom) {
      const before = JSON.parse(readFileSync(join(dir, v.rewrittenFrom), 'utf8'))
      const after = JSON.parse(text)
      const replaced = new Set(v.replacedWrapperTypes ?? [])
      for (const key of Object.keys(before)) {
        if (key === 'wrappers' || key === 'updatedAt') continue
        check(`${v.name}: kept top-level "${key}"`, stable(before[key]) === stable(after[key]))
      }
      const afterWrappers = new Set((after.wrappers as unknown[]).map(stable))
      for (const w of before.wrappers as { type: string }[]) {
        if (replaced.has(w.type)) continue
        check(`${v.name}: kept wrapper "${w.type}" byte for byte`, afterWrappers.has(stable(w)))
      }
    }
  }

  console.log('containers written by iOS')
  for (const c of out.containers) {
    const mk = await importMasterKey(fromHex(c.mkHex))
    const plain = await attempt(`${c.name}: decrypts`, () =>
      decryptBytes(mk, read(c.file), { expectedId: c.id, expectedKind: c.kind }),
    )
    if (!plain) continue
    const expected =
      c.plaintextUtf8 !== undefined
        ? utf8(c.plaintextUtf8)
        : c.plaintextHex !== undefined
          ? fromHex(c.plaintextHex)
          : lcgBytes(c.plaintextLcg!.size, c.plaintextLcg!.seed)
    if (c.kind === 'settings' && c.name === 'ios-written-settings') {
      // Milestone 5: settings.vds written on iOS parses unchanged and merges with the web's.
      const json = JSON.parse(new TextDecoder().decode(plain))
      try {
        const settings = parseSettings(json)
        check(`${c.name}: parseSettings leaves it unchanged`, JSON.stringify(settings) === JSON.stringify(json))
        const merged = mergeSettings(defaultSettings(), settings)
        check(
          `${c.name}: merges (${liveTemplates(merged).length} live templates, ${merged.places.length} places)`,
          liveTemplates(merged).length === 1 && merged.places.length === 1 && merged.showPrompts.value === false,
        )
      } catch (e) {
        check(`${c.name}: web parser`, false, (e as Error).message)
      }
    }
    if (c.kind === 'entry' || c.kind === 'index') {
      // Milestone 2: entries and indexes written on iOS must pass the app's own parsers, and
      // fields iOS doesn't know must survive.
      const json = JSON.parse(new TextDecoder().decode(plain))
      try {
        if (c.kind === 'entry') {
          const entry = parseEntry(json, c.id)
          check(`${c.name}: parseEntry accepts it`, entry.id === c.id)
          if ('futureEntryField' in json) {
            check(`${c.name}: unknown fields kept`, 'futureEntryField' in entry && !!entry.location)
          }
          if (c.name.startsWith('ios-located-entry')) {
            // Milestone 5: locations written on iOS are exactly what parseLocation produces.
            const location = parseLocation(json.location)
            check(`${c.name}: parseLocation accepts it`, location !== null)
            check(
              `${c.name}: location already in the web's normal form`,
              JSON.stringify(location) === JSON.stringify(json.location),
              JSON.stringify(json.location),
            )
          }
        } else {
          const index = parseIndex(json)
          check(
            `${c.name}: parseIndex accepts it (${index.entries.length} entries)`,
            index.entries.length === json.entries.length,
          )
        }
      } catch (e) {
        check(`${c.name}: web parser`, false, (e as Error).message)
      }
    }
    check(
      `${c.name}: plaintext matches (${expected.length} bytes)`,
      toHex(plain) === toHex(expected),
    )
  }

  console.log('containers damaged by iOS (the web reader must refuse them)')
  for (const t of out.tampered) {
    const mk = await importMasterKey(fromHex(t.mkHex))
    try {
      await decryptBytes(mk, read(t.file), { expectedId: t.id, expectedKind: t.kind })
      check(`${t.name}: rejected`, false, 'decrypted without error')
    } catch (e) {
      const name = (e as Error).name
      check(`${t.name}: rejected with ${t.expect}`, name === t.expect, `got ${name}`)
    }
  }

  console.log('Argon2id KEKs derived by iOS')
  for (const a of out.argon2id) {
    const kek = await argon2Kek(a.passphrase, fromBase64(a.salt), a.params)
    check(
      `m=${a.params.memoryKiB} t=${a.params.iterations} p=${a.params.parallelism}`,
      toHex(kek) === a.kekHex,
    )
  }

  console.log('recovery words encoded by iOS')
  for (const b of out.bip39) {
    const entropy = await attempt(`${b.words.slice(0, 2).join(' ')}…: decodes`, () =>
      wordsToEntropy(b.words),
    )
    if (entropy)
      check(`${b.words.slice(0, 2).join(' ')}…: same entropy`, toHex(entropy) === b.entropyHex)
  }

  if (out.recovery) {
    console.log('a vault written by iOS, through the recovery tool')
    const r = out.recovery
    const base = join(dir, r.folder)
    const walk = (d: string, prefix = ''): string[] =>
      readdirSync(d).flatMap((n) =>
        statSync(join(d, n)).isDirectory() ? walk(join(d, n), `${prefix}${n}/`) : [`${prefix}${n}`],
      )
    const files = walk(base).map((p) => ({ path: `VaultDiary/${p}`, blob: new Blob([readFileSync(join(base, p))]) }))
    const collected = await collect(files)
    check('recovery: vault.json found', collected.vaults.length === 1, `${collected.vaults.length}`)
    for (const [label, secret] of [
      ['passphrase', { passphrase: r.passphrase }],
      ['recovery words', { words: r.recoveryWords.join(' ') }],
    ] as const) {
      const mk = await attempt(`recovery: unlocks with the ${label}`, () => unlock(collected, secret))
      if (!mk) continue
      const result = await decryptAll(mk, collected)
      check(`recovery (${label}): no problems`, result.problems.length === 0, result.problems.join('; '))
      check(
        `recovery (${label}): ${r.outputs.length} files out`,
        result.outputs.length === r.outputs.length,
        result.outputs.map((o) => o.path).join(', '),
      )
      for (const want of r.outputs) {
        const got = result.outputs.find((o) => o.path === want.path)
        const bytes = got ? new Uint8Array(await got.blob.arrayBuffer()) : null
        const expected = want.utf8 !== undefined ? utf8(want.utf8) : lcgBytes(want.lcg!.size, want.lcg!.seed)
        check(`recovery (${label}): ${want.path} byte-identical`, !!bytes && toHex(bytes) === toHex(expected))
      }
    }
  }

  console.log(`\n${passes} passed, ${failures} failed`)
  if (failures > 0) process.exit(1)
}
