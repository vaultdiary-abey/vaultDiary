// The menu of an entry in a list: open, edit, copy, share, change the date or delete it without
// opening it. A small menu at the pointer on wide screens, a bottom sheet on phones.
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import { getShareWarned, setShareWarned } from '../core/prefs'
import { formatDay } from '../lib/dates'
import { entryAsText } from '../lib/plainEntry'
import { displayTitle, type Entry } from '../model/entry'
import { useController } from './controllerContext'
import { changeDate, confirmDelete, deleteWithUndo, leaveEntry } from './entryActions'
import { setEntryMenu, useEntryMenuTarget, type EntryMenuTarget } from './entryMenuStore'
import { Icon, type IconName } from './icons'
import { ModalSheet } from './ModalSheet'
import { href } from './router'
import { toast } from './toast'
import { usePhone, useWide } from './useMedia'

const canShare = () => typeof navigator !== 'undefined' && typeof navigator.share === 'function'

async function share(entry: Entry) {
  try {
    await navigator.share({ text: entryAsText(entry) })
  } catch (e) {
    // Closing the share sheet is not a failure.
    if ((e as Error).name !== 'AbortError') toast("Couldn't share this entry")
  }
}

async function copyText(entry: Entry) {
  try {
    await navigator.clipboard.writeText(entryAsText(entry))
    toast('Text copied')
  } catch {
    toast("The browser didn't allow copying")
  }
}

interface Action {
  label: string
  icon: IconName
  run: () => void
  danger?: boolean
}

function Menu({
  target,
  entry,
  actions,
  onClose,
}: {
  target: EntryMenuTarget
  entry: Entry
  actions: Action[]
  onClose: () => void
}) {
  const ref = useRef<HTMLDivElement>(null)
  const phone = usePhone()
  const [pos, setPos] = useState({ left: target.x, top: target.y })
  /** The finger that opened the menu is still down: only a press that starts here counts. */
  const pressed = useRef(false)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    if (!phone) {
      const margin = 8
      setPos({
        left: Math.max(margin, Math.min(target.x, innerWidth - el.offsetWidth - margin)),
        top: Math.max(margin, Math.min(target.y, innerHeight - el.offsetHeight - margin)),
      })
    }
    el.querySelector<HTMLElement>('[role="menuitem"]')?.focus({ preventScroll: true })
  }, [target, phone])

  const onKey = (e: KeyboardEvent) => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
    const i = items.indexOf(document.activeElement as HTMLElement)
    const go = (n: number) => items[(n + items.length) % items.length]?.focus()
    if (e.key === 'Escape' || e.key === 'Tab') onClose()
    else if (e.key === 'ArrowDown') go(i + 1)
    else if (e.key === 'ArrowUp') go(i < 0 ? -1 : i - 1)
    else if (e.key === 'Home') go(0)
    else if (e.key === 'End') go(-1)
    else return
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div
      className="entry-menu-layer"
      onPointerDown={() => (pressed.current = true)}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressed.current) onClose()
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        if (e.target === e.currentTarget && pressed.current) onClose()
      }}
    >
      <div
        ref={ref}
        className="entry-menu"
        style={phone ? undefined : pos}
        onKeyDown={onKey}
        data-testid="entry-menu"
      >
        <div className="entry-menu-head" aria-hidden="true">
          <strong>{displayTitle(entry)}</strong>
          <span>{formatDay(entry.date, 'short')}</span>
        </div>
        <div role="menu" aria-label={`Actions for ${displayTitle(entry)}`}>
          {actions.map((a) => (
            <button
              key={a.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              className={a.danger ? 'danger' : ''}
              onClick={(e) => {
                // detail 0: chosen with the keyboard or a screen reader.
                if (!pressed.current && e.detail > 0) return
                onClose()
                a.run()
              }}
            >
              <Icon name={a.icon} size={18} />
              {a.label}
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}

function DateSheet({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const c = useController()
  const [date, setDate] = useState(entry.date)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    try {
      await changeDate(c, entry.id, date)
      onClose()
      if (date !== entry.date) toast(`Moved to ${formatDay(date, 'short')}`)
    } catch (e) {
      setError((e as Error).message)
    }
  }
  return (
    <ModalSheet label="Change date" onClose={onClose}>
      <form
        className="stack"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <h2>Change date</h2>
        <div className="field">
          <label htmlFor="menu-date">Date of this entry</label>
          <input
            id="menu-date"
            type="date"
            value={date}
            required
            onChange={(e) => setDate(e.target.value)}
          />
        </div>
        <p className="hint">Moves the entry to another day; the time stays.</p>
        {error && <p className="note note-error">{error}</p>}
        <button className="primary big" type="submit" disabled={!date}>
          Save
        </button>
        <button className="ghost big" type="button" onClick={onClose}>
          Cancel
        </button>
      </form>
    </ModalSheet>
  )
}

function ShareSheet({ entry, onClose }: { entry: Entry; onClose: () => void }) {
  const [skip, setSkip] = useState(false)
  return (
    <ModalSheet label="Share this entry?" onClose={onClose}>
      <div className="stack">
        <h2>Share this entry?</h2>
        <p>
          The shared copy leaves your diary <strong>unencrypted</strong>: whoever gets it can read
          it. Only the text is shared, not photos or files.
        </p>
        <label className="check">
          <input type="checkbox" checked={skip} onChange={(e) => setSkip(e.target.checked)} /> Don't
          show this again
        </label>
        <button
          className="primary big"
          type="button"
          onClick={() => {
            if (skip) setShareWarned()
            onClose()
            void share(entry)
          }}
        >
          Share
        </button>
        <button className="ghost big" type="button" onClick={onClose}>
          Cancel
        </button>
      </div>
    </ModalSheet>
  )
}

/** Rendered once by the Shell; rows open it through useEntryMenuTrigger. */
export function EntryMenuHost() {
  const c = useController()
  const wide = useWide()
  const target = useEntryMenuTarget()
  const [sheet, setSheet] = useState<{ kind: 'date' | 'share'; entry: Entry } | null>(null)
  const entry = target ? (c.session?.entries.get(target.id) ?? null) : null

  // Going to another page (or locking) closes the menu.
  useEffect(() => {
    const close = () => setEntryMenu(null)
    window.addEventListener('hashchange', close)
    return () => {
      window.removeEventListener('hashchange', close)
      close()
    }
  }, [])

  const close = () => {
    const row = target?.row
    setEntryMenu(null)
    if (row?.isConnected) row.focus({ preventScroll: true })
  }

  const actionsFor = (e: Entry, to: string): Action[] => {
    const go = (hash: string) => () => {
      location.hash = hash
    }
    const list: Action[] = [{ label: 'Open', icon: 'timeline', run: go(to) }]
    if (!c.readOnly) {
      const edit = href({ name: 'entry', id: e.id, edit: true })
      list.push({ label: 'Edit', icon: 'edit', run: go(edit) })
    }
    list.push({ label: 'Copy text', icon: 'copy', run: () => void copyText(e) })
    if (canShare()) {
      list.push({
        label: 'Share…',
        icon: 'share',
        run: () => (getShareWarned() ? void share(e) : setSheet({ kind: 'share', entry: e })),
      })
    }
    if (!c.readOnly) {
      list.push({
        label: 'Change date…',
        icon: 'calendar',
        run: () => setSheet({ kind: 'date', entry: e }),
      })
      list.push({
        label: 'Delete',
        icon: 'trash',
        danger: true,
        run: () => {
          if (!confirmDelete()) return
          // An editor open beside the list saves first, so Undo brings back its last words too.
          void c.flushEditors().then(() => {
            deleteWithUndo(c, e.id)
            leaveEntry(e.id, wide, e.date)
          })
        },
      })
    }
    return list
  }

  return (
    <>
      {target && entry && (
        <Menu
          key={target.id}
          target={target}
          entry={entry}
          actions={actionsFor(entry, target.to)}
          onClose={close}
        />
      )}
      {sheet?.kind === 'date' && <DateSheet entry={sheet.entry} onClose={() => setSheet(null)} />}
      {sheet?.kind === 'share' && <ShareSheet entry={sheet.entry} onClose={() => setSheet(null)} />}
    </>
  )
}
