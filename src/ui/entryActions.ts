// Actions on an entry shared by its page, the editor and the entry menu.
import type { Controller } from '../core/controller'
import type { Entry } from '../model/entry'
import { navigate, parseRoute } from './router'
import { toast } from './toast'

/** Asks, then deletes the entry with a few seconds of Undo. False if the user changed their mind. */
export function confirmDelete(): boolean {
  return confirm('Delete this entry and its attachments?')
}

export function deleteWithUndo(c: Controller, id: string): void {
  c.deleteEntry(id)
  toast('Entry deleted', {
    ms: 5000,
    action: {
      label: 'Undo',
      run: () => {
        if (c.undoDelete(id)) toast('Entry restored')
        else toast("Too late to undo: it's already deleted")
      },
    },
  })
}

/** Leaves the page of an entry that was just deleted from a list beside it. */
export function leaveEntry(id: string, wide: boolean, date: string): void {
  const r = parseRoute(location.hash)
  if (r.name === 'entry' && r.id === id) {
    navigate(wide ? { name: 'timeline', tag: null } : { name: 'day', date }, true)
  } else if (r.name === 'insights' && r.entry === id) {
    navigate({ name: 'insights', month: r.month, day: r.day }, true)
  }
}

export async function changeDate(c: Controller, id: string, date: string): Promise<void> {
  await c.flushEditors()
  const session = c.session
  const stored = session?.entries.get(id)
  if (!session || !stored || stored.date === date) return
  const next: Entry = { ...stored, date, updatedAt: new Date().toISOString() }
  await session.save(next)
}
