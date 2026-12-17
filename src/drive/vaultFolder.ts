// Finds or creates VaultDiary/ (with entries/ and files/ inside it) in Drive's hidden app data
// folder. See docs/HIDDEN_STORAGE.md §3: the layout is exactly the old visible folder's, one
// level down; only the Drive "space" differs.
import type { DriveClient, DriveFile } from './types'

export const ROOT_NAME = 'VaultDiary'
export const APP_PROPERTY: [string, string] = ['vaultdiary', 'root']
export const VAULT_FILE = 'vault.json'
export const INDEX_FILE = 'index.vdi'
export const SETTINGS_FILE = 'settings.vds'

export interface VaultLocation {
  rootId: string
  entriesId: string
  filesId: string
}

export interface FoundVault {
  location: VaultLocation
  vaultFile: DriveFile | null
  indexFile: DriveFile | null
}

function newest(files: DriveFile[]): DriveFile | null {
  return [...files].sort((a, b) => (a.modifiedTime < b.modifiedTime ? 1 : -1))[0] ?? null
}

async function subfolder(drive: DriveClient, rootId: string, name: string, children: DriveFile[]) {
  const existing = children.find((f) => f.name === name && f.mimeType.endsWith('.folder'))
  return existing ?? (await drive.createFolder(name, rootId))
}

/** Creates a missing entries/ or files/ subfolder: only call it for a folder that is a vault. */
async function describe(
  drive: DriveClient,
  rootId: string,
  children: DriveFile[],
): Promise<FoundVault> {
  const entries = await subfolder(drive, rootId, 'entries', children)
  const files = await subfolder(drive, rootId, 'files', children)
  return {
    location: { rootId, entriesId: entries.id, filesId: files.id },
    vaultFile: newest(children.filter((f) => f.name === VAULT_FILE)),
    indexFile: newest(children.filter((f) => f.name === INDEX_FILE)),
  }
}

/**
 * Looks for the vault in the hidden app data folder: folders with the app property
 * vaultdiary=root, or else folders named VaultDiary; oldest first, and the first one that holds
 * a vault.json wins. A folder without vault.json is not a vault (for example a move from the old
 * visible folder that hasn't finished): null, and nothing is written to it.
 */
export async function findVaultFolder(drive: DriveClient): Promise<FoundVault | null> {
  let candidates = await drive.findFolders({ appProperty: APP_PROPERTY })
  if (!candidates.length) candidates = await drive.findFolders({ name: ROOT_NAME })
  for (const folder of candidates) {
    const children = await drive.list(folder.id)
    if (children.some((f) => f.name === VAULT_FILE)) return describe(drive, folder.id, children)
  }
  return null
}

/**
 * Creates a new, empty VaultDiary folder inside the hidden app data folder. Never reuses an
 * existing folder (one without vault.json may be a move still in progress elsewhere). Callers
 * check with findVaultFolder first that no vault exists (never a second vault in a Drive).
 */
export async function createVaultFolder(drive: DriveClient): Promise<FoundVault> {
  const root = await drive.createFolder(ROOT_NAME, null, {
    [APP_PROPERTY[0]]: APP_PROPERTY[1],
  })
  return describe(drive, root.id, [])
}
