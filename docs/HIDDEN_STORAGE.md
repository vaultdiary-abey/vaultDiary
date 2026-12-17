# Hidden storage in Google Drive (appDataFolder)

> Copy of the iPhone app's `docs/HIDDEN_STORAGE.md` (iOS-only parts removed), kept here as the
> contract the web app follows. The web app's notes are at the end.

From iOS Milestone 7.5 the vault lives in Google Drive's hidden app data folder, not in a visible
VaultDiary/ folder in My Drive. Users can't see these files in Drive (no Recents, no search, no My
Drive), so they can't delete them by accident. The vault format does not change: same folder
layout, same file names, same bytes, same encryption (FORMAT.md). Only the Drive "space" the files
live in changes.

This document is the contract for every Vault Diary client (iOS, web, Android). Follow it exactly.

## 1. Scope and OAuth

- Scope: https://www.googleapis.com/auth/drive.appdata (non-sensitive).
- Plus: the openid, email, profile scopes the Google sign-in adds.
- Cloud project: one Google Cloud project (222526151697) for every client. The hidden folder
  belongs to the project: iOS Release, iOS Dev and web clients only share the vault because they
  are OAuth clients of the same project.
- The web app does NOT request drive.file at all.
- A sign-in from before this change (drive.file only) must be asked for the new scope. If the user
  refuses, show a clear message and a way to try again. Nothing is lost.

## 2. Drive v3 calls

REST against https://www.googleapis.com/drive/v3 (uploads: https://www.googleapis.com/upload/drive/v3).

| Call                   | Parameters                                                                                                                                                                                          | Notes                                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| files.list             | q=…, spaces=appDataFolder, pageSize=1000, orderBy=createdTime, fields=nextPageToken,files(id,name,size,md5Checksum,modifiedTime,mimeType,appProperties), pageToken                                  | spaces=appDataFolder on EVERY list. Without it Drive never returns hidden files. Follow nextPageToken until it is absent |
| find the root          | q=mimeType='application/vnd.google-apps.folder' and trashed=false and appProperties has { key='vaultdiary' and value='root' }; if none, the same with name='VaultDiary' instead of the app property | oldest first; the first candidate that contains a vault.json wins                                                        |
| children               | q='<folderId>' in parents and trashed=false                                                                                                                                                         |                                                                                                                          |
| by name                | q='<folderId>' in parents and name='<name>' and trashed=false                                                                                                                                       | duplicates: the newest modifiedTime wins                                                                                 |
| create the root folder | POST files {"name":"VaultDiary","mimeType":"application/vnd.google-apps.folder","parents":["appDataFolder"],"appProperties":{"vaultdiary":"root"}}                                                  | parents: ["appDataFolder"] (the alias of the hidden folder)                                                              |
| create a subfolder     | POST files {"name":"entries","mimeType":"…folder","parents":["<rootId>"]}                                                                                                                           | parent is a folder inside appDataFolder; it inherits the space                                                           |
| small file             | POST upload/files?uploadType=multipart with metadata {"name":…,"parents":["<folderId>"],"mimeType":"application/octet-stream"}                                                                      | vault.json, entries, index, settings                                                                                     |
| big file               | POST upload/files?uploadType=resumable (same metadata), then PUT the bytes with Content-Range; PUT bytes \*/<total> asks where a session stands (308 + Range)                                       | attachments; sessions are restarted after 5 days                                                                         |
| replace content        | PATCH upload/files/<id>?uploadType=media                                                                                                                                                            |                                                                                                                          |
| download               | GET files/<id>?alt=media (optionally Range: bytes=a-b, expect 206)                                                                                                                                  |                                                                                                                          |
| delete                 | DELETE files/<id>                                                                                                                                                                                   | see §4                                                                                                                   |

Unchanged from before: backoff retries (dropped connections, 429, 5xx, 403
rateLimitExceeded/userRateLimitExceeded), one token refresh and retry on 401, resumable uploads,
Range downloads for streaming.

## 3. Layout and how the vault is found

```
appDataFolder/                 (Drive's hidden app folder; not a real folder you create)
  VaultDiary/                  appProperties {vaultdiary: root}
    vault.json
    index.vdi
    settings.vds
    entries/<id>.vde
    files/<id>.vdf
```

Exactly the layout of the old visible folder, one level down. Subfolders inside appDataFolder work
(confirmed on real Google Drive in December 2026: a real 45-file, 150 MB vault was moved, listed
back, checked and synced between two iPhones). Finding the vault is the same lookup as before,
only with spaces=appDataFolder. A missing entries/ or files/ subfolder is created. A folder without
vault.json is not a vault.

"Never create a second vault in a Drive" now means: never create a second vault in the hidden
folder. Creating a vault first looks; if a vault.json exists it refuses.

## 4. Deletes

Files in appDataFolder can't be trashed: PATCH {"trashed":true} fails with
notSupportedForAppDataFolderFiles. So a client deletes them with DELETE files/<id>, which is
permanent (there is no Drive trash for hidden files).

The vault's own delete rules are unchanged: deleting an entry deletes its .vde; an attachment file
is deleted only when no entry uses it any more; the vanished-entries protection still keeps local
copies if many entries disappear at once. "Delete this diary" now deletes the hidden VaultDiary
folder for good instead of moving it to the trash, and the UI says so.

## 5. Changes feed

Vault Diary does not use changes.getStartPageToken / changes.list (neither the web nor iOS): sync
lists the entries folder and compares names and md5 checksums. If a client ever uses the changes
feed, it must pass spaces=appDataFolder and never reuse a page token from the old visible folder.

## 6. Transfers: four at a time

When many files move (first open on a new browser, first sync), run up to 4 transfers at once, not
one by one. All transfers share one backoff: when Drive answers a rate limit, every transfer
waits, so a burst slows down instead of failing. Entry downloads can be fetched 4 ahead but are
still applied one by one in order, so the sync rules don't change. Entry uploads in sync stay one
at a time (each has its own revision check); attachments can upload in parallel.

## 7. How users delete the data

Google Drive (web) → Settings (gear) → Manage apps → Vault Diary → Options → Delete hidden app
data. This deletes the encrypted vault in Drive for good. Copies on devices are not affected.

---

## Web app notes (this repository)

- Scope: only `drive.appdata` (`DRIVE_SCOPE` in `src/drive/types.ts`), requested with
  `include_granted_scopes: false` so the token never carries the old `drive.file` grant. The web
  app reads the email address from Drive's `about` call, so it doesn't ask for `openid`, `email`
  or `profile`. A refused or unticked permission shows `SCOPE_REFUSED` (`src/drive/auth.ts`) and
  the user can sign in again.
- Every list goes through `HttpDrive.queryNow` with `spaces=appDataFolder`. The list `fields` are
  `id,name,mimeType,size,md5Checksum,modifiedTime,parents,appProperties` (this document's list,
  plus `parents`).
- `HiddenOnlyDrive` (`src/drive/guard.ts`) refuses any request naming a file id that didn't come
  from a hidden-storage list, or from a file created inside a known hidden folder, in this page
  session. The vault's folders are looked up again on every visit (`Controller.ensureLocation`).
- First start after the move: `clearStoredDriveIds` (`src/storage/db.ts`) forgets every saved
  Drive id (folder ids, vault.json id, entry ids, upload sessions). Sync then picks up each
  entry's new id from the hidden folder by name; when the md5 matches what this device last
  synced, it records the id without downloading again.
- The web app has no "Delete this diary" (deleting the vault from Drive); users delete it with §7.
  Settings shows those steps.
- The web app never reads or writes the old visible VaultDiary folder and has no move feature.
- Entry downloads in sync: up to 4 at once (each entry reconciled on its own, with the same
  revision checks as before). Attachment uploads: up to 4 at once. Backups: 4 downloads ahead,
  written to the zip in order. One shared limit of 4 requests and one shared rate-limit backoff in
  `src/drive/throttle.ts`.
