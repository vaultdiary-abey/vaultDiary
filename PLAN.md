# Vault Diary — Phase 1 plan

Phase 1 only. Phase 2 (search, tags UI, thumbnails, media players, passkeys) is out of scope.

## Build order (one or more commits each)

1. Scaffold: Vite + React + TS, lint/format/test tooling, this plan.
2. Crypto core (`src/crypto/`): byte helpers, BIP39, VDV1 container (chunked AES-256-GCM),
   vault.json (MK wrapped by Argon2id passphrase key and HKDF recovery key). Tests.
3. `FORMAT.md` documenting the exact on-disk format.
4. Python `recovery/recover.py` + committed fixture vault written by the app's own code, and a
   cross-check test.
5. Drive layer: GIS token client, Drive REST v3 client (`drive.file` then; since the move to hidden
   storage `drive.appdata`, see docs/HIDDEN_STORAGE.md), resumable uploads, an
   in-memory fake Drive for tests and for `npm run dev:fake`.
6. Local store (Dexie), upload queue with backoff, sync engine with conflict copies. Tests with
   fake-indexeddb + fake Drive.
7. UI: sign-in, setup (passphrase, 24 words, confirm 3 words, printable sheet), unlock (passphrase or
   recovery words), forced passphrase reset, Today / day view, editor with autosave and attachments,
   timeline, month calendar, settings (auto-lock, change passphrase, storage, backup zip), themes,
   auto-lock, READ_ONLY flag.
8. PWA + strict CSP.
9. `recovery/recovery.html` single offline file (built by `scripts/build-recovery.mjs`).
10. GitHub Action (build once, deploy to Firebase Hosting and GitHub Pages), `SETUP.md`,
    `TESTPLAN.md`, README.

## Assumptions and decisions

- **Google sign-in script.** The spec asks for the Google Identity Services token client, which is
  only available as Google's hosted script (`https://accounts.google.com/gsi/client`). That is the
  one third-party script the app loads, only when the user taps "Sign in" / "Continue", and the CSP
  allows nothing else. No analytics, fonts or CDNs.
- **One build, two hosts.** Vite `base: './'` and hash routing so the identical `dist/` works at
  the Firebase root and at the GitHub Pages sub-path (`/vaultDiary/`).
- **READ_ONLY** is a build-time flag (`VITE_READ_ONLY=true`). Because the Action builds once, it
  applies to both hosts; it is read from the repository variable `READ_ONLY`.
- **CSP** is delivered as a `<meta>` tag (both hosts) and additionally as an HTTP header on
  Firebase (which also adds `frame-ancestors`, which a meta tag can't). Dev server has no CSP
  (Vite's HMR needs inline scripts).
- **IDs** are 128-bit random values written as 32 lowercase hex characters.
- **Header** carries `id` and `kind` in addition to the fields in the spec, so a file can be
  verified against its name and AAD can be rebuilt by recovery tools without the file name.
- **Empty files** still have exactly one (empty) chunk so truncation to zero chunks is detected.
- **AAD strings** are ASCII text (`VDV1/chunk/<id>/<index>/<last>`), easy to reproduce in Python.
- **Recovery HKDF** uses a random 16-byte salt stored in vault.json and a fixed `info` string.
- **Passphrase** is NFC-normalised UTF-8; minimum 10 characters.
- **MK in memory** is a non-extractable WebCrypto key. Changing the passphrase therefore asks for
  the current passphrase (or happens right after a recovery-word unlock, while the raw key is
  briefly available). JavaScript cannot guarantee memory is zeroed; we drop references and zero
  the byte arrays we own.
- **Offline unlock** uses a cached copy of vault.json in IndexedDB, so the app opens and works
  offline after the first sign-in.
- **Change detection** on Drive uses each file's `md5Checksum` (every write re-encrypts with new IVs,
  so content changes always change the checksum).
- **Conflicts**: if an entry changed both locally and on Drive since the last sync, Drive's version
  keeps the id and the local version is saved as a new entry titled "… (conflict copy)". A local
  delete against a remote edit keeps the remote edit.
- **Index** (`index.vdi`) holds entry summaries (no bodies). A new device shows the timeline from it
  immediately, then downloads every entry into the offline cache.
- **Attachments** are encrypted on the device into a Blob stored in the IndexedDB upload queue, then
  uploaded with Drive resumable uploads in 8 MiB slices (Drive requires multiples of 256 KiB).
- **Upload queue keeps running while locked** (it only holds ciphertext), as long as the Google
  token is valid.
- **Tags** stay in the entry format (always `[]` for now); there is no tags UI (Phase 2).
- **Mood** is a simple 5-step picker.
- **Backup zip** uses the "store" method (ciphertext doesn't compress). Values that don't fit a
  classic zip go into ZIP64 fields, exactly as the iPhone app writes them (`src/lib/zip.ts`):
  - A file of 0xFFFFFFFF bytes or more: both 32-bit sizes are 0xFFFFFFFF in the local and central
    headers, with an extra field 0x0001 holding size and stored size (8 bytes each), version 45.
  - A local header at offset 0xFFFFFFFF or later: 0xFFFFFFFF in the central header and the offset in
    the same extra field, after the sizes if they are there too, version 45.
  - 65,535 files or more, or a central directory of 0xFFFFFFFF bytes or more or starting there or
    later: a ZIP64 end record (56 bytes) and locator (20 bytes) before the normal end record, whose
    fields that don't fit are 0xFFFF / 0xFFFFFFFF.
  - No compression, zip encryption, data descriptors or splitting.
- **Recovery tools** accept a folder, a backup zip, or Google Drive's own "Download folder" zips
  (deflate, possibly split into several zips), and identify files by extension and header id, not by
  file name.
- **Fixture**: the committed sample vault uses the app's real code and KDF parameters. One attachment
  is written with a 64 KiB chunk size (the header carries the chunk size) to keep the repo small
  while still testing multi-chunk decryption in Python; the 4 MiB boundaries are covered by Vitest.

# Phase 2 plan

Four milestones, each merged and tagged (`phase2-A` …) after review. Format additions are
"revision 2" in FORMAT.md; nothing changes `v`.

- **A. Passkey unlock** — WebAuthn PRF wrappers in vault.json, vault.json merge on push,
  unknown entry/attachment fields kept, "Update available — reload", setup docs for the
  `vaultdiary-abey` organisation, SECURITY.md.
- **B. Media and recording** — viewers (photo, audio, video, PDF via bundled pdf.js), in-app
  recording with crash-safe IndexedDB chunks, on-device thumbnails as `.vdf` (`thumbFileId`).
- **C. Search, tags, mood, streaks** — on-device full-text search, filters, tag management,
  streaks and a year heatmap.
- **D. Templates and polish** — templates in `settings.vds` (kind `"settings"`), writing prompts.

Decisions for A:

- Add-passkey is three taps (passphrase → create → confirm). Each WebAuthn call gets its own tap
  because Safari only allows them from a user gesture.
- The passphrase wrapper gets an optional `updatedAt` so "newest passphrase wins" can be decided;
  for Phase 1 wrappers the vault's `updatedAt` stands in.
- Local vault.json changes are stored as pending operations in IndexedDB (`vaultOps`) and
  re-applied to Drive's copy before each push.
- The provider and default label come from the authenticator's AAGUID when it is a known one,
  otherwise from the device type. They are display-only.

Decisions for B:

- pdf.js 6.4.299 bundled and lazy-loaded. pdf.js 6 no longer has the `isEvalSupported` option
  because it has no eval code at all (checked in the bundled files).
- Recording format: MP4 on Apple browsers, WebM on Chrome/Android/Firefox. Chrome can record
  MP4 too, but only emits data when the recording stops, which defeats crash safety.
- In-progress recordings are encrypted in IndexedDB with a per-recording key wrapped by MK
  (local only, not part of FORMAT.md).
- Photos from the in-app camera are JPEG stills from the live camera stream (so it works the
  same on every device); "Attach files" still offers the camera roll and the native camera.
- Max length: a "Longest video" setting (default 5 min); voice notes are capped at 60 min.
- Thumbnails: JPEG, longest side 320 px. Entries that differ only in `thumbFileId` merge instead of
  becoming conflict copies (the background job runs on every device).
- `npm run build:e2e`: a production build in mode "e2e" with the fake Drive, so e2e tests run with
  the real CSP and service worker. CI checks the fake Drive is not in `dist/`.

Decisions for C:

- Search: MiniSearch 7.2.0 (bundled), fields title, body (Markdown as plain text), tags and
  attachment names; prefix matching, small typos (words of 5+ letters), case- and
  accent-insensitive, all words must match. Entries still downloading are searched by their
  index summary. Kept up to date incrementally.
- The optional search cache is used: indexing 3,000 long entries took ~0.5 s on a server (more on
  a phone); loading the cache ~30 ms. Stored encrypted with container kind "cache" (local only).
- Search and filters live in the Timeline tab; a new Insights tab has streaks, the heatmap, mood
  stats and the tag list (with rename). Tag rename needs every entry downloaded first.
- Streak: consecutive days with entries up to today; a day without an entry yet doesn't break
  it until it is over.

Decisions for D:

- settings.vds is merged between devices like vault.json is: templates by id (newest wins,
  tombstones for deletions), the prompt switch by its own timestamp.
- Writing prompts: 30 built-in prompts, one per day (rotating by date), "Another" steps on.
  Nothing is fetched.
- Default title (requested): an entry saved without a title gets "<date> · Entry <n>", where n is
  its place among that day's entries by creation time. The title field shows it greyed out
  beforehand. It is stored as the real title (so it shows in recovery output too).

# Phase 3 plan

Three milestones, each merged and tagged (`phase3-A` …) after review. Format additions are
"revision 3" in FORMAT.md; nothing changes `v`.

- **A. On this day, writing nudge, export, backup reminder.**
- **B. Streaming playback** for large video and audio through the service worker (Range
  requests; keys stay in the page).
- **C. HEIC viewing copies** (`viewCopyFileId`) and plain-words "can't play this video".

Decisions for A:

- "On this day" uses the unlocked diary (decrypted entries plus index summaries), so it works
  offline and finds entries still downloading. Only on Today; 29 Feb entries show on 28 Feb in
  other years.
- Writing nudge: per-device time (default 20:00, can be turned off); "Not today" lasts until
  midnight. Shown on Today, re-checked every minute while open.
- Backup reminder: the date of the last encrypted backup lives in `settings.vds` (`lastBackup`,
  merged by timestamp) so a backup on the laptop also quiets the phone. A vault never backed up
  counts from its creation. The banner waits until this device has synced at least once, so a
  new device doesn't nag on stale settings. "Back up now" signs in to Google first if needed.
- Export re-checks the passphrase (Argon2 unwrap) or a passkey (PRF unwrap) and allows one
  export within 5 minutes. Markdown export reuses the recovery tools' layout and code
  (`buildOutputs` in src/recovery/export.ts); a test checks the export of the fixture is
  byte-identical to the recovery output. Entries still downloading block the export.
- PDF: a print view (oldest entry first) and the browser's Print → Save as PDF. Photos are
  scaled to at most 1600 px for print to keep memory low on phones; photos the browser can't
  decode (HEIC on Chrome) print their thumbnail; audio, video and other files are listed.

Decisions for B:

- Our own service worker (`src/sw.ts`, vite-plugin-pwa `injectManifest`) replaces the generated
  one with the same precache, offline navigation and update prompt, plus a fetch handler for
  `<scope>stream/<token>/<name>` (scope-relative, so it works under `/vaultDiary/` on Pages).
- The worker answers with 206 (or 200 without a Range header) and a body it pulls from the page
  1 MiB at a time, only as the player reads; it has no keys. It finds the page by the token it
  registered, then the request's client id, then by asking every open window.
- The page reads the header once (one 4 KiB Range request), unwraps the file key, then fetches
  whole chunks by index; 4 chunks are cached and the next one prefetched.
- Local encrypted copy first (an attachment still in the upload queue), else Drive Range
  requests. Drive answering 200 (ignoring Range) is treated as an error, never a full download.
- Expired Google sign-in: the read waits, the player pauses and shows Continue; after signing in
  the same request carries on.
- Fallback to the full-decrypt viewer (with its 200 MB warning) when: no service worker controls
  the page, it doesn't answer a ping, the header can't be read, or the player's requests never
  reach the worker (then streaming is off until the app reloads).
- Diagnostics page `#/stream-test` (Settings → About → "Test video streaming on this device"), kept
  after the prototype step: locked it plays a file from the device, unlocked an attachment
  from Drive, and reports whether requests went through the service worker.

Decisions for C:

- HEIC = `image/heic|heif` (and `-sequence`) or a `.heic/.heif` name. "Can decode" is checked
  once per page load with a 467-byte HEIC image bundled in the app (createImageBitmap, then
  `<img>`), so viewers decide without downloading the photo.
- Viewing copy on attach when the browser can decode HEIC; stored like a thumbnail but not
  cached on the device (it can be several MB). HEIC thumbnails are made from the viewing copy
  when there is one, so Chrome gets thumbnails too.
- Viewer: original on browsers that decode HEIC; otherwise the viewing copy (with a note that
  Download saves the original); otherwise the thumbnail and Download. If the viewing copy can't
  be loaded (e.g. Google sign-in needed after reopening the app), it says why and offers Try
  again.
- "Make viewing copies for older photos": batches of 10, newest first, then waits until at most
  3 files are waiting to upload; Stop/resume any time; a photo that fails twice is skipped.
  Signs in to Google first if needed. Only offered on browsers that can decode HEIC.
- Videos: the codec is read from the MP4/MOV sample description (`hvc1/hev1` HEVC, `avc1`
  H.264, …), then `canPlayType` is asked about that codec (asking about `video/quicktime`
  gives false "no"s in Chrome). If the browser says no, or the player fails, a plain message
  and Download. No transcoding.
- Recovery: viewing copies exported as `<id8 of original>-<name without extension>-view.jpg`,
  linked in the entry's Markdown; both tools and the fixture cover it. The app's Markdown
  export includes them too; the PDF print view uses them on browsers that can't decode HEIC.
