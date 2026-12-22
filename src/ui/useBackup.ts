import { useState } from 'react'
import type { CopyPlan } from '../core/encryptedCopy'
import { saveBlob } from '../lib/download'
import { localDate } from '../model/entry'
import { useController } from './controllerContext'

export interface CopyProgress {
  done: number
  total: number
  bytes: number
}

/**
 * Makes an encrypted copy and saves the .zip; shared by Settings and the reminder banner.
 * If some attachments are only on another device, it stops at `incomplete` first, so the user
 * decides (see MissingFilesSheet).
 */
export function useBackup() {
  const c = useController()
  const [checking, setChecking] = useState(false)
  const [progress, setProgress] = useState<CopyProgress | null>(null)
  const [incomplete, setIncomplete] = useState<CopyPlan | null>(null)
  const [error, setError] = useState<string | null>(null)

  const save = async (plan: CopyPlan) => {
    setIncomplete(null)
    setError(null)
    const { bytes } = plan
    setProgress({ done: 0, total: plan.items.length, bytes })
    try {
      const zip = await c.encryptedCopy(plan, (done, total) => setProgress({ done, total, bytes }))
      saveBlob(zip, `VaultDiary-backup-${localDate()}.zip`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setProgress(null)
    }
  }

  const run = async () => {
    setError(null)
    setChecking(true)
    let plan: CopyPlan
    try {
      // After the app was reopened, Google needs a new sign-in first (straight from the tap).
      if (!c.auth.hasToken()) await c.signIn()
      plan = await c.planEncryptedCopy()
    } catch (e) {
      setError((e as Error).message)
      return
    } finally {
      setChecking(false)
    }
    if (plan.missing.length) setIncomplete(plan)
    else await save(plan)
  }

  return {
    /** Looking at what is in Drive, before anything is downloaded. */
    checking,
    progress,
    incomplete,
    cancel: () => setIncomplete(null),
    error,
    setError,
    run,
    save,
  }
}

/** When the last encrypted copy was made, from settings.vds (synced), or null if never. */
export function useLastBackup(): string | null {
  return useController().session?.settings.lastBackup.value ?? null
}
