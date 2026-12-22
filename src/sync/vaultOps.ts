// Records a local change to vault.json: applies it to this device's copy immediately and keeps
// it as a pending operation, so the next sync can merge it onto Drive's copy (see
// src/crypto/vaultMerge.ts) instead of overwriting changes made on other devices.
import { parseVault, type VaultFile } from '../crypto/vault'
import {
  applyVaultOps,
  mergeVault,
  stripSeq,
  type PendingVaultOp,
  type VaultOp,
} from '../crypto/vaultMerge'
import { KV, type VaultDB } from '../storage/db'

const SEQ_KEY = 'vaultOpSeq'

/** Another device set up recovery words while these were on screen: nothing was written. */
export class RecoveryWordsSetUpElsewhereError extends Error {
  constructor() {
    super('Recovery words were already set up for this diary on another device.')
    this.name = 'RecoveryWordsSetUpElsewhereError'
  }
}

export async function recordVaultOps(db: VaultDB, ops: VaultOp[]): Promise<VaultFile> {
  return db.transaction('rw', db.kv, async () => {
    const json = await db.getKv<string>(KV.vaultJson)
    if (!json) throw new Error('No vault on this device.')
    const { vault: next, recoveryWordsLost } = applyVaultOps(parseVault(json), ops)
    if (recoveryWordsLost) throw new RecoveryWordsSetUpElsewhereError()
    const pending = (await db.getKv<PendingVaultOp[]>(KV.vaultOps)) ?? []
    let seq = (await db.getKv<number>(SEQ_KEY)) ?? 0
    for (const op of ops) pending.push({ ...op, seq: ++seq })
    await db.setKv(SEQ_KEY, seq)
    await db.setKv(KV.vaultOps, pending)
    await db.setKv(KV.vaultJson, JSON.stringify(next, null, 2))
    await db.setKv(KV.vaultDirty, true)
    return next
  })
}

/**
 * Takes over Drive's vault.json. Changes made here that still wait for a sync are applied on top
 * and keep waiting (one recorded while the file was downloading can't be lost). Returns this
 * device's new copy, or null if nothing changed.
 */
export async function adoptRemoteVault(
  db: VaultDB,
  text: string,
  md5: string | null,
): Promise<string | null> {
  return db.transaction('rw', db.kv, async () => {
    const json = await db.getKv<string>(KV.vaultJson)
    if (!json) return null
    const local = parseVault(json)
    if (parseVault(text).vaultId !== local.vaultId) {
      throw new Error('vault.json on Drive belongs to a different vault than this device.')
    }
    let next = text
    if (await db.getKv<boolean>(KV.vaultDirty)) {
      const ops = (await db.getKv<PendingVaultOp[]>(KV.vaultOps)) ?? []
      next = JSON.stringify(mergeVault(text, local, stripSeq(ops)).vault, null, 2)
    } else {
      await db.setKv(KV.vaultMd5, md5)
    }
    if (next === json) return null
    await db.setKv(KV.vaultJson, next)
    return next
  })
}
