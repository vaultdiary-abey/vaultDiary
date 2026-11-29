# make-test-vectors

Test vectors for the Vault Diary iOS app, made by this app's **real** crypto modules
(`src/crypto/*`, `src/model/entry.ts`) — nothing here reimplements crypto.

```bash
npm ci
# Write vectors.json and containers/*.bin
node tools/make-test-vectors/run.mjs generate <out-dir>
# Check files the iOS tests wrote (vaults, containers, tampered files, KEKs, recovery words)
node tools/make-test-vectors/run.mjs verify <dir-with-ios-output.json>
```

- `run.mjs` bundles the script with esbuild (Vite's `?raw` import of the BIP39 word list needs a
  bundler), then runs it in Node.
- `random.ts` records every byte the app's code draws from `crypto.getRandomValues`, so another
  implementation can replay them and must produce byte-identical files.
- What is covered: Argon2id (FORMAT.md parameters, NFD/NFC, p = 2), BIP39 encode/decode with
  error cases, HKDF for recovery and passkey KEKs, MK wrap for every wrapper type, entry / index /
  settings / file containers (empty, chunk boundaries, 4 MiB chunks), and a full `vault.json` with
  a passkey PRF slot plus an unknown wrapper type and an unknown top-level field.
