// Writes JSON test vectors made by the web app's real crypto code, for the iOS app's tests.
// Run through run.mjs: `node tools/make-test-vectors/run.mjs generate <out-dir>`.
//
// Output: <out-dir>/vectors.json plus <out-dir>/containers/*.bin (encrypted files exactly as the
// app writes them). Every operation that draws randomness records the bytes it drew ("random",
// hex, in order), so a reimplementation that replays them must produce byte-identical output.
import { execSync } from 'node:child_process'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { recording, lcgBytes } from './random'
import { fromHex, toBase64, toBase64Url, toHex, utf8 } from '../../src/crypto/bytes'
import { entropyToWords, normaliseWords, wordsToEntropy } from '../../src/crypto/bip39'
import {
  encryptBytes,
  decryptBytes,
  importMasterKey,
  DEFAULT_CHUNK_SIZE,
  type FileKind,
} from '../../src/crypto/container'
import {
  makePasskeyWrapper,
  passkeyAad,
  passkeyKek,
  unwrapWithPasskey,
} from '../../src/crypto/passkey'
import {
  argon2Kek,
  createVault,
  DEFAULT_ARGON2,
  mkAad,
  recoveryKek,
  RECOVERY_HKDF_INFO,
  unwrapMk,
  unwrapWithPassphrase,
  unwrapWithRecoveryWords,
  wrapMk,
  type Argon2Params,
} from '../../src/crypto/vault'
import { buildIndex, type Entry } from '../../src/model/entry'

const MK_HEX = '8f3a6c1d2e4b5a69788796a5b4c3d2e1f00f1e2d3c4b5a69788796a5b4c3d2e1'
const SAMPLE_PASSPHRASE = 'correct horse battery staple'

function seq(length: number, start = 0): Uint8Array<ArrayBuffer> {
  return Uint8Array.from({ length }, (_, i) => (start + i) & 0xff)
}

async function errorOf(fn: () => Promise<unknown>): Promise<{ name: string; message: string }> {
  try {
    await fn()
  } catch (e) {
    const err = e as Error
    return { name: err.name, message: err.message }
  }
  throw new Error('expected an error')
}

// ---------------------------------------------------------------------------------------------
// Argon2id (FORMAT.md §3.1)

interface Argon2Case {
  name: string
  /** Exactly as typed; the app NFC-normalises it before hashing. */
  passphrase: string
  salt: string
  params: Argon2Params
  kekHex: string
}

async function argon2Cases(): Promise<Argon2Case[]> {
  const inputs: { name: string; passphrase: string; salt: Uint8Array; params: Argon2Params }[] = [
    {
      name: 'app parameters (FORMAT.md: m=65536 KiB, t=3, p=1)',
      passphrase: SAMPLE_PASSPHRASE,
      salt: seq(16),
      params: DEFAULT_ARGON2,
    },
    {
      name: 'NFD input hashes like NFC (é, ü, ï, ö typed as base letter + combining mark)',
      passphrase: 'Café ünïcöde passphrase',
      salt: seq(16, 0x40),
      params: DEFAULT_ARGON2,
    },
    {
      name: 'NFC form of the previous case: same KEK',
      passphrase: 'Café ünïcöde passphrase',
      salt: seq(16, 0x40),
      params: DEFAULT_ARGON2,
    },
    {
      name: 'emoji and CJK',
      passphrase: '日記 🔐 vault ✨ дневник',
      salt: seq(16, 0x80),
      params: { memoryKiB: 8192, iterations: 1, parallelism: 1 },
    },
    {
      name: 'minimum memory the readers accept',
      passphrase: 'short',
      salt: seq(16, 0xf0),
      params: { memoryKiB: 8192, iterations: 2, parallelism: 1 },
    },
    {
      name: 'parallelism 2 (valid per FORMAT.md, never written by the app)',
      passphrase: SAMPLE_PASSPHRASE,
      salt: seq(16),
      params: { memoryKiB: 8192, iterations: 1, parallelism: 2 },
    },
  ]
  const out: Argon2Case[] = []
  for (const input of inputs) {
    const kek = await argon2Kek(input.passphrase, input.salt, input.params)
    out.push({
      name: input.name,
      passphrase: input.passphrase,
      salt: toBase64(input.salt),
      params: input.params,
      kekHex: toHex(kek),
    })
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// BIP39 (FORMAT.md §3.2)

async function bip39Cases() {
  const entropies = [
    '00'.repeat(32),
    'ff'.repeat(32),
    '7f'.repeat(32),
    '80'.repeat(32),
    toHex(seq(32)),
    toHex(lcgBytes(32, 39)),
  ]
  const encode = []
  for (const hex of entropies) {
    encode.push({ entropyHex: hex, words: await entropyToWords(fromHex(hex)) })
  }

  const sample = encode[5].words
  const swapped = [...sample]
  ;[swapped[0], swapped[1]] = [swapped[1], swapped[0]]
  const decodeInputs: { name: string; input: string }[] = [
    { name: 'exact words', input: sample.join(' ') },
    { name: 'upper case, commas, newlines and tabs', input: sample.join(',\n\t').toUpperCase() },
    { name: 'four-letter prefixes', input: sample.map((w) => w.slice(0, 4)).join(' ') },
    { name: 'numbered list as printed', input: sample.map((w, i) => `${i + 1}. ${w}`).join('\n') },
    { name: 'accented letters split words (NFKD)', input: sample.join(' ').replace(/a/, 'á') },
    { name: 'only 23 words', input: sample.slice(0, 23).join(' ') },
    { name: '25 words', input: [...sample, sample[0]].join(' ') },
    { name: 'unknown word', input: ['zzzz', ...sample.slice(1)].join(' ') },
    { name: 'checksum fails (two words swapped)', input: swapped.join(' ') },
    { name: 'empty', input: '' },
  ]
  const decode = []
  for (const { name, input } of decodeInputs) {
    try {
      const entropy = await wordsToEntropy(input)
      decode.push({ name, input, normalised: normaliseWords(input), entropyHex: toHex(entropy) })
    } catch (e) {
      const err = e as Error
      decode.push({
        name,
        input,
        normalised: normaliseWords(input),
        error: { name: err.name, message: err.message },
      })
    }
  }
  return { encode, decode }
}

// ---------------------------------------------------------------------------------------------
// HKDF (recovery §3.2, passkey §3.3)

async function hkdfCases() {
  const recovery = []
  for (const [entropy, salt] of [
    [seq(32), seq(16, 0x10)],
    [lcgBytes(32, 39), lcgBytes(16, 40)],
  ]) {
    recovery.push({
      ikmHex: toHex(entropy),
      salt: toBase64(salt),
      info: RECOVERY_HKDF_INFO,
      kekHex: toHex(await recoveryKek(entropy, salt)),
    })
  }
  const passkey = []
  for (const [prf, prfSalt] of [
    [seq(32, 0xa0), seq(32, 0x20)],
    [lcgBytes(32, 41), lcgBytes(32, 42)],
  ]) {
    passkey.push({
      prfOutputHex: toHex(prf),
      prfSalt: toBase64Url(prfSalt),
      info: 'VaultDiary passkey wrap v1',
      kekHex: toHex(await passkeyKek(prf, prfSalt)),
    })
  }
  return { recovery, passkey }
}

// ---------------------------------------------------------------------------------------------
// MK wrap / unwrap for every wrapper type (§3.1–3.3)

async function mkWrapCases() {
  const vaultId = toHex(seq(16, 0x30))
  const slotId = toHex(seq(16, 0x50))
  const aads = [
    { type: 'passphrase', aad: mkAad(vaultId, 'passphrase') },
    { type: 'recovery', aad: mkAad(vaultId, 'recovery') },
    { type: 'webauthn-prf', slotId, aad: passkeyAad(vaultId, slotId) },
  ]
  const kek = lcgBytes(32, 77)
  const out = []
  for (const { type, aad, slotId: id } of aads) {
    const { value, random } = await recording(() => wrapMk(kek, fromHex(MK_HEX), aad))
    const back = await unwrapMk(kek, value, aad)
    if (!back || toHex(back) !== MK_HEX) throw new Error('unwrap failed')
    out.push({
      type,
      vaultId,
      slotId: id,
      aad: new TextDecoder().decode(aad),
      kekHex: toHex(kek),
      mkHex: MK_HEX,
      iv: value.iv,
      ct: value.ct,
      random,
    })
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// Containers (§4, §5)

function sampleEntries(): Entry[] {
  const first = {
    id: toHex(seq(16, 0xe0)),
    date: '2026-11-03',
    createdAt: '2026-11-03T01:15:00.000Z',
    updatedAt: '2026-11-03T01:20:41.512Z',
    title: 'Morning walk — “quotes”, emoji 🌿 and \\ backslash',
    body: '# Heading\n\nMarkdown **text** with a list:\n\n- one\n- two\n\nTab\there, <b>html</b> & "quotes".\n',
    tags: ['walk', 'Café'],
    mood: 4,
    attachments: [
      {
        fileId: toHex(seq(16, 0xf0)),
        name: 'IMG_0042.HEIC',
        mime: 'image/heic',
        size: 2311420,
        thumbFileId: toHex(seq(16, 0x11)),
        viewCopyFileId: toHex(seq(16, 0x12)),
        futureAttachmentField: { kept: true },
      },
    ],
    location: {
      lat: 1.438012,
      lon: 103.788741,
      accuracy: 35,
      label: 'Woodlands, Singapore',
      city: 'Woodlands',
      region: '',
      country: 'Singapore',
      source: 'auto',
      capturedAt: '2026-11-03T01:15:00.000Z',
    },
    futureEntryField: ['unknown fields must survive', 1.5, null],
  } as Entry
  const second: Entry = {
    id: toHex(seq(16, 0xd0)),
    date: '2026-11-02',
    createdAt: '2026-11-02T10:00:00.000Z',
    updatedAt: '2026-11-02T10:00:00.000Z',
    title: '',
    body: '',
    tags: [],
    mood: null,
    attachments: [],
  }
  return [first, second]
}

interface ContainerCase {
  name: string
  file: string
  kind: FileKind
  id: string
  chunkSize: number
  size: number
  /** Exactly one of these describes the plaintext. */
  plaintextUtf8?: string
  plaintextHex?: string
  plaintextLcg?: { seed: number; size: number }
  random: string
}

async function containerCases(outDir: string): Promise<ContainerCase[]> {
  const mk = await importMasterKey(fromHex(MK_HEX))
  const [entry1, entry2] = sampleEntries()
  const index = buildIndex([entry1, entry2])
  const settings = {
    v: 1,
    templates: [],
    showPrompts: { value: true, updatedAt: '2026-11-02T09:00:00.000Z' },
  }
  type Plain = Pick<ContainerCase, 'plaintextUtf8' | 'plaintextHex' | 'plaintextLcg'>
  const lcg = (seed: number, size: number): Plain => ({ plaintextLcg: { seed, size } })
  const cases: { name: string; kind: FileKind; id: string; chunkSize?: number; plain: Plain }[] = [
    {
      name: 'entry',
      kind: 'entry',
      id: entry1.id,
      plain: { plaintextUtf8: JSON.stringify(entry1) },
    },
    {
      name: 'entry-minimal',
      kind: 'entry',
      id: entry2.id,
      plain: { plaintextUtf8: JSON.stringify(entry2) },
    },
    {
      name: 'index',
      kind: 'index',
      id: toHex(seq(16, 0xc0)),
      plain: { plaintextUtf8: JSON.stringify(index) },
    },
    {
      name: 'settings',
      kind: 'settings',
      id: toHex(seq(16, 0xb0)),
      plain: { plaintextUtf8: JSON.stringify(settings) },
    },
    { name: 'file-empty', kind: 'file', id: toHex(seq(16, 0x01)), plain: { plaintextHex: '' } },
    {
      name: 'file-small-chunks-exact-boundary',
      kind: 'file',
      id: toHex(seq(16, 0x02)),
      chunkSize: 1024,
      plain: lcg(2, 3 * 1024),
    },
    {
      name: 'file-small-chunks-one-past-boundary',
      kind: 'file',
      id: toHex(seq(16, 0x03)),
      chunkSize: 1024,
      plain: lcg(3, 3 * 1024 + 1),
    },
    {
      name: 'file-small-chunks-one-short-of-boundary',
      kind: 'file',
      id: toHex(seq(16, 0x04)),
      chunkSize: 1024,
      plain: lcg(4, 1023),
    },
    {
      // The app's real chunk size (4 MiB), crossing into a second chunk.
      name: 'file-app-chunk-size-two-chunks',
      kind: 'file',
      id: toHex(seq(16, 0x05)),
      plain: lcg(5, DEFAULT_CHUNK_SIZE + 1000),
    },
  ]
  const out: ContainerCase[] = []
  for (const c of cases) {
    const plaintext =
      c.plain.plaintextUtf8 !== undefined
        ? utf8(c.plain.plaintextUtf8)
        : c.plain.plaintextHex !== undefined
          ? fromHex(c.plain.plaintextHex)
          : lcgBytes(c.plain.plaintextLcg!.size, c.plain.plaintextLcg!.seed)
    const { value: data, random } = await recording(() =>
      encryptBytes(mk, c.id, c.kind, plaintext, c.chunkSize),
    )
    const back = await decryptBytes(mk, data, { expectedId: c.id, expectedKind: c.kind })
    if (toHex(back) !== toHex(plaintext)) throw new Error(`round trip failed: ${c.name}`)
    const file = `containers/${c.name}.bin`
    writeFileSync(join(outDir, file), data)
    out.push({
      name: c.name,
      file,
      kind: c.kind,
      id: c.id,
      chunkSize: c.chunkSize ?? DEFAULT_CHUNK_SIZE,
      size: plaintext.length,
      ...c.plain,
      random,
    })
  }
  return out
}

// ---------------------------------------------------------------------------------------------
// A full vault.json (§3) with a passkey slot and fields this version doesn't know

async function sampleVault() {
  const created = await recording(() => createVault(SAMPLE_PASSPHRASE))
  const { vault, recoveryWords } = created.value
  const createdVaultJson = JSON.stringify(vault, null, 2)

  const rawMk = await unwrapWithPassphrase(vault, SAMPLE_PASSPHRASE)
  const prfOutput = lcgBytes(32, 100)
  const passkey = await recording(() =>
    makePasskeyWrapper(vault.vaultId, rawMk, {
      id: toHex(seq(16, 0x60)),
      label: 'iPhone Face ID',
      provider: 'icloud-keychain',
      rpId: 'vaultdiary-abey.github.io',
      credentialId: lcgBytes(20, 101),
      prfSalt: lcgBytes(32, 102),
      prfOutput,
      createdAt: '2026-11-01T09:00:00.000Z',
    }),
  )
  vault.wrappers.push(passkey.value)
  // A wrapper type and a top-level field from a "future version": every writer must keep them.
  vault.wrappers.push({
    type: 'future-wrapper-type',
    id: toHex(seq(16, 0x70)),
    opaque: { nested: [1, 2.5, 'x', null, true], unicode: 'ü 🔑' },
  })
  ;(vault as unknown as Record<string, unknown>).futureTopLevelField = { keep: 'me', n: 0.1 }
  const vaultJson = JSON.stringify(vault, null, 2)

  // Check the sample opens every way.
  const viaRecovery = await unwrapWithRecoveryWords(vault, recoveryWords)
  const viaPasskey = await unwrapWithPasskey(vault, passkey.value, prfOutput)
  if (toHex(viaRecovery) !== toHex(rawMk) || toHex(viaPasskey) !== toHex(rawMk)) {
    throw new Error('sample vault does not open')
  }
  const wrongPassphrase = await errorOf(() => unwrapWithPassphrase(vault, 'not the passphrase'))

  return {
    passphrase: SAMPLE_PASSPHRASE,
    recoveryWords,
    mkHex: toHex(rawMk),
    createRandom: created.random,
    createdVaultJson,
    passkey: {
      slotId: passkey.value.id,
      prfOutputHex: toHex(prfOutput),
      random: passkey.random,
    },
    vaultJson,
    wrongPassphraseError: wrongPassphrase,
  }
}

export async function main(outDir: string) {
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(join(outDir, 'containers'), { recursive: true })
  let commit = 'unknown'
  try {
    commit = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim()
  } catch {
    // not a git checkout
  }
  const vectors = {
    about:
      'Vault Diary test vectors written by the web app (tools/make-test-vectors). Hex is lowercase; base64 is standard with padding unless a field says base64url.',
    webCommit: commit,
    formatRevision: 4,
    mkHex: MK_HEX,
    argon2id: await argon2Cases(),
    bip39: await bip39Cases(),
    hkdf: await hkdfCases(),
    mkWrap: await mkWrapCases(),
    containers: await containerCases(outDir),
    vault: await sampleVault(),
  }
  writeFileSync(join(outDir, 'vectors.json'), JSON.stringify(vectors, null, 2) + '\n')
  console.log(`Wrote ${join(outDir, 'vectors.json')} (web commit ${commit.slice(0, 7)})`)
}
