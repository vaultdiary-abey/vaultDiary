import { useCallback, useEffect, useRef, useState } from 'react'
import type { VaultSession } from '../../core/session'
import { formatBytes, saveBlob } from '../../lib/download'
import { formatDay, formatTime, parseDate, today } from '../../lib/dates'
import { renderMarkdown } from '../../lib/markdown'
import {
  defaultTitle,
  displayTitle,
  MOODS,
  newEntry,
  type Attachment,
  type Entry,
} from '../../model/entry'
import { promptFor } from '../../model/prompts'
import { defaultSettings, liveTemplates } from '../../model/settings'
import { canRecord } from '../../media/recorder'
import { AttachmentViewer } from '../AttachmentViewer'
import { RecordSheet, type RecordMode } from '../RecordSheet'
import { Thumb } from '../Thumb'
import { TagEditor } from '../TagEditor'
import { tagCounts } from '../../model/tags'
import {
  Banner,
  Chip,
  EmptyState,
  ErrorNote,
  IconButton,
  PageBar,
  Popover,
  ProgressBar,
} from '../components'
import { Icon } from '../icons'
import { modKey, SAVE_EVENT } from '../shortcuts'
import { useWide } from '../useMedia'
import { useController } from '../controllerContext'
import { confirmDelete, deleteWithUndo } from '../entryActions'
import { goBack, href, navigate, type Route } from '../router'
import { useIncomingFiles } from '../useIncomingFiles'
import { LocationChip, LocationSheet } from '../Location'
import {
  geolocationAvailable,
  LocationError,
  locateNow,
  permissionState,
} from '../../location/locate'
import { getLocationState, setLocationState } from '../../core/prefs'
import { livePlaces } from '../../model/settings'
import type { EntryLocation } from '../../model/location'

const AUTOSAVE_DELAY = 800

/** Unsaved new entries, so creating one doesn't remount the editor when its URL changes. */
const drafts = new Map<string, Entry>()

export function NewEntry({
  date,
  template,
  prompt,
}: {
  date: string | null
  template?: string | null
  prompt?: number | null
}) {
  const c = useController()
  useEffect(() => {
    const day = date ?? today()
    const draft = newEntry(day)
    const t = template
      ? liveTemplates(c.session?.settings ?? defaultSettings()).find((x) => x.id === template)
      : undefined
    if (t) {
      draft.title = t.title
      draft.body = t.body
      draft.tags = [...t.tags]
    } else if (prompt !== null && prompt !== undefined) {
      draft.body = `> ${promptFor(day, prompt)}\n\n`
    }
    drafts.set(draft.id, draft)
    navigate({ name: 'entry', id: draft.id, edit: true }, true)
  }, [c, date, template, prompt])
  return null
}

/** An entry's place among its day's entries (by creation time), for the default title. */
function entryNumberIn(session: VaultSession, e: Entry): number {
  const earlier = (x: { id: string; date: string; createdAt: string }) =>
    x.date === e.date && x.id !== e.id && x.createdAt <= e.createdAt
  return (
    [...session.entries.values()].filter(earlier).length +
    [...session.summaries.values()].filter(earlier).length +
    1
  )
}

function isBlank(e: Entry): boolean {
  return !e.title.trim() && !e.body.trim() && e.attachments.length === 0 && e.mood === null
}

export function EntryPage({
  id,
  edit,
  closeTo,
}: {
  id: string
  edit: boolean
  /** Desktop: where Close (and Delete) lead; the Timeline by default. */
  closeTo?: Route
}) {
  const c = useController()
  const session = c.session
  const entry = session?.entries.get(id) ?? drafts.get(id)
  const summary = session?.summaries.get(id)

  if (!entry) {
    return (
      <div className="doc">
        <EmptyState
          icon={summary ? 'sync' : 'alert'}
          title={
            summary
              ? 'This entry is still downloading from Google Drive…'
              : "This entry doesn't exist (it may have been deleted)."
          }
          action={<a href={href({ name: 'day', date: null })}>Back to today</a>}
        />
      </div>
    )
  }
  if (edit && !c.readOnly) return <Editor initial={entry} isDraft={drafts.has(id)} />
  return <EntryView entry={entry} closeTo={closeTo} />
}

function useAttachmentDownload() {
  const c = useController()
  const [progress, setProgress] = useState<Record<string, number>>({})
  const [error, setError] = useState<string | null>(null)
  const download = async (a: Attachment) => {
    setError(null)
    setProgress((p) => ({ ...p, [a.fileId]: 0 }))
    try {
      const blob = await c.attachmentBlob(a, (done, total) =>
        setProgress((p) => ({ ...p, [a.fileId]: total ? done / total : 0 })),
      )
      saveBlob(blob, a.name)
    } catch (e) {
      setError(`${a.name}: ${(e as Error).message}`)
    } finally {
      setProgress((p) => {
        const next = { ...p }
        delete next[a.fileId]
        return next
      })
    }
  }
  return { download, progress, error, clearError: () => setError(null) }
}

function UploadState({ fileId }: { fileId: string }) {
  const c = useController()
  const item = c.uploads.items().find((u) => u.fileId === fileId)
  if (!item) return null
  if (item.active) {
    return (
      <span className="upload-state">
        Uploading {Math.round((item.uploaded / item.size) * 100)}%
        <ProgressBar value={item.uploaded} max={item.size} />
      </span>
    )
  }
  const why = !c.online ? 'offline' : c.uploads.blocked === 'auth' ? 'needs sign-in' : 'queued'
  return <span className="upload-state muted">Waiting to upload ({why})</span>
}

function AttachmentList(props: { attachments: Attachment[]; onRemove?: (a: Attachment) => void }) {
  const { download, progress, error, clearError } = useAttachmentDownload()
  const [viewing, setViewing] = useState<Attachment | null>(null)
  if (!props.attachments.length) return null
  return (
    <section className="attachments" id="attachments" aria-label="Attachments">
      {viewing && <AttachmentViewer attachment={viewing} onClose={() => setViewing(null)} />}
      <ul>
        {props.attachments.map((a) => (
          <li key={a.fileId}>
            <button
              className="thumb-button"
              onClick={() => setViewing(a)}
              tabIndex={-1}
              aria-hidden="true"
            >
              <Thumb attachment={a} large />
            </button>
            <div className="attachment-main">
              <button
                className="attachment-name link"
                onClick={() => setViewing(a)}
                aria-label={`Open ${a.name}`}
              >
                {a.name}
              </button>
              <span className="muted small">{formatBytes(a.size)}</span>
              <UploadState fileId={a.fileId} />
            </div>
            <div className="attachment-actions">
              {a.fileId in progress ? (
                <ProgressBar value={progress[a.fileId]} max={1} />
              ) : (
                <IconButton icon="download" label="Download" onClick={() => void download(a)} />
              )}
              {props.onRemove && (
                <IconButton
                  icon="trash"
                  label="Remove"
                  className="danger"
                  onClick={() => props.onRemove?.(a)}
                />
              )}
            </div>
          </li>
        ))}
      </ul>
      <ErrorNote message={error} onClose={clearError} />
    </section>
  )
}

function shortDate(date: string): string {
  return parseDate(date).toLocaleDateString(undefined, {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: date.slice(0, 4) === today().slice(0, 4) ? undefined : 'numeric',
  })
}

/** The count chip: jumps to the attachments below the text. */
function AttachmentChip({ n }: { n: number }) {
  if (!n) return null
  return (
    <Chip
      icon="paperclip"
      onClick={() =>
        document
          .getElementById('attachments')
          ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }
      label={`${n} ${n === 1 ? 'attachment' : 'attachments'}`}
    >
      {n}
    </Chip>
  )
}

function EntryView({ entry, closeTo }: { entry: Entry; closeTo?: Route }) {
  const c = useController()
  const wide = useWide()
  const [locOpen, setLocOpen] = useState(false)
  const mood = MOODS.find((m) => m.value === entry.mood)
  /** Changing the place of a saved entry; its date stays as it is. */
  const setLocation = async (location: EntryLocation | null) => {
    const session = c.session
    const stored = session?.entries.get(entry.id)
    if (!session || !stored) return
    const next: Entry = { ...stored, updatedAt: new Date().toISOString() }
    if (location) next.location = location
    else delete next.location
    await session.save(next)
  }
  const remove = () => {
    if (!confirmDelete()) return
    deleteWithUndo(c, entry.id)
    if (wide) navigate(closeTo ?? { name: 'timeline', tag: null }, true)
    else navigate({ name: 'day', date: entry.date }, true)
  }
  return (
    <>
      <PageBar
        inline={wide}
        heading={false}
        leading={
          wide ? (
            <IconButton
              icon="close"
              label="Close"
              shortcut="Esc"
              href={href(closeTo ?? { name: 'timeline', tag: null })}
            />
          ) : (
            <IconButton
              icon="back"
              label="Back"
              onClick={() => goBack({ name: 'day', date: entry.date })}
            />
          )
        }
        actions={
          !c.readOnly && (
            <>
              <IconButton icon="trash" label="Delete" className="danger" onClick={remove} />
              <a
                className="primary small button-like"
                href={href({ name: 'entry', id: entry.id, edit: true })}
              >
                <Icon name="edit" size={16} /> Edit
              </a>
            </>
          )
        }
      />
      <article className="doc entry-view">
        <p className="muted entry-dateline">
          <a href={href({ name: 'day', date: entry.date })}>{formatDay(entry.date)}</a> ·{' '}
          {formatTime(entry.createdAt)}
        </p>
        <h1 className="entry-title">{displayTitle(entry)}</h1>
        <div className="meta-chips chips">
          {mood && (
            <Chip label={`Mood: ${mood.label}`}>
              <span aria-hidden="true">{mood.emoji}</span> {mood.label}
            </Chip>
          )}
          {entry.tags.map((t) => (
            <a key={t} className="chip tag" href={href({ name: 'timeline', tag: t })}>
              #{t}
            </a>
          ))}
          <span className="loc-line">
            <LocationChip
              location={entry.location}
              onEdit={c.readOnly ? undefined : () => setLocOpen(true)}
            />
          </span>
          <AttachmentChip n={entry.attachments.length} />
        </div>
        {locOpen && (
          <LocationSheet
            location={entry.location}
            onChange={setLocation}
            onClose={() => setLocOpen(false)}
          />
        )}
        <div
          className="markdown"
          // Sanitised by DOMPurify in renderMarkdown.
          dangerouslySetInnerHTML={{ __html: renderMarkdown(entry.body) }}
        />
        <AttachmentList attachments={entry.attachments} />
      </article>
    </>
  )
}

/** Keeps a bottom toolbar above the on-screen keyboard (iOS Safari doesn't resize the page). */
function useKeyboardInset() {
  useEffect(() => {
    const vv = window.visualViewport
    if (!vv) return
    const root = document.documentElement
    const update = () => {
      const inset = Math.max(0, window.innerHeight - vv.height - vv.offsetTop)
      root.style.setProperty('--kb-inset', `${Math.round(inset)}px`)
    }
    update()
    vv.addEventListener('resize', update)
    vv.addEventListener('scroll', update)
    return () => {
      vv.removeEventListener('resize', update)
      vv.removeEventListener('scroll', update)
      root.style.removeProperty('--kb-inset')
    }
  }, [])
}

type SaveState = 'saved' | 'pending' | 'saving' | 'error' | 'new'

function Editor({ initial, isDraft }: { initial: Entry; isDraft: boolean }) {
  const c = useController()
  const session = c.session!
  const [draft, setDraft] = useState(initial)
  const wide = useWide()
  const [pop, setPop] = useState<'date' | 'mood' | 'tags' | null>(null)
  const bodyRef = useRef<HTMLTextAreaElement>(null)
  const fileRef = useRef<HTMLInputElement>(null)
  const [state, setState] = useState<SaveState>(isDraft ? 'new' : 'saved')
  const [error, setError] = useState<string | null>(null)
  const [encrypting, setEncrypting] = useState<
    { id: number; name: string; done: number; total: number }[]
  >([])
  const [finishing, setFinishing] = useState(false)
  const editorRef = useRef<HTMLDivElement>(null)
  /** Files are added one after the other, also when more are pasted meanwhile. */
  const attachingRef = useRef<Promise<void>>(Promise.resolve())
  const jobRef = useRef(0)
  /** The entry was deleted or discarded: files still being added have nowhere to go. */
  const goneRef = useRef(false)
  const [recording, setRecording] = useState<RecordMode | null>(null)
  const [knownTags] = useState(() =>
    tagCounts((c.session?.list() ?? []).map((i) => (i.kind === 'entry' ? i.entry : i.summary))),
  )
  const draftRef = useRef(initial)
  const dirtyRef = useRef(false)
  const savedOnceRef = useRef(!isDraft)
  const baseRef = useRef(initial.updatedAt)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const savingRef = useRef<Promise<void>>(Promise.resolve())
  const mountedRef = useRef(true)
  const [locOpen, setLocOpen] = useState(false)
  const [locating, setLocating] = useState(false)
  const [askLocation, setAskLocation] = useState(false)

  const save = useCallback(async () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current)
      timerRef.current = null
    }
    const run = async () => {
      if (!dirtyRef.current || session.locked) return
      const current = draftRef.current
      if (!savedOnceRef.current && isBlank(current)) return
      dirtyRef.current = false
      const toSave = { ...current, updatedAt: new Date().toISOString() }
      // No title: save it as "<date> · Entry n" (n = its place among that day's entries).
      if (!toSave.title.trim()) {
        toSave.title = defaultTitle(toSave.date, entryNumberIn(session, toSave))
        draftRef.current = { ...draftRef.current, title: toSave.title }
        setDraft(draftRef.current)
      }
      setState('saving')
      try {
        await session.save(toSave)
        baseRef.current = toSave.updatedAt
        savedOnceRef.current = true
        drafts.delete(toSave.id)
        setState(dirtyRef.current ? 'pending' : 'saved')
      } catch (e) {
        dirtyRef.current = true
        setState('error')
        setError(`Could not save: ${(e as Error).message}`)
      }
    }
    savingRef.current = savingRef.current.then(run)
    return savingRef.current
  }, [session])

  const entryNumber = (e: Entry) => entryNumberIn(session, e)

  const update = (patch: Partial<Entry>) => {
    const next = { ...draftRef.current, ...patch }
    draftRef.current = next
    dirtyRef.current = true
    setDraft(next)
    setState('pending')
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => void save(), AUTOSAVE_DELAY)
  }

  /** Sets the location without touching the save state of an entry that is still blank. */
  const setLocation = (location: EntryLocation | null) => {
    const next = { ...draftRef.current }
    if (location) next.location = location
    else delete next.location
    if (!savedOnceRef.current && isBlank(next)) {
      draftRef.current = next
      setDraft(next)
      return
    }
    draftRef.current = next
    dirtyRef.current = true
    setDraft(next)
    setState('pending')
    void save()
  }

  // A new entry for today gets the current location once, in the background: writing and
  // saving never wait for it. Past dates and existing entries are left alone.
  const runAutoLocation = useCallback(async () => {
    setLocating(true)
    try {
      const loc = await locateNow(livePlaces(session.settings))
      setLocationState('asked')
      const id = initial.id
      if (mountedRef.current) {
        const d = draftRef.current
        if (!d.location && d.date === today()) setLocation(loc)
        return
      }
      // The editor was closed before the position arrived: add it to the saved entry.
      const stored = session.entries.get(id)
      if (stored && !stored.location && stored.date === today() && !session.locked) {
        await session.save({ ...stored, location: loc, updatedAt: new Date().toISOString() })
      }
    } catch (e) {
      // Denied or timed out: leave it empty and don't ask again (Settings shows "Location off").
      if (e instanceof LocationError) setLocationState('off', e.reason)
    } finally {
      if (mountedRef.current) setLocating(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, initial.id])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!isDraft || initial.location || initial.date !== today()) return
    if (!session.settings.addLocation.value || !geolocationAvailable()) return
    const state = getLocationState()
    if (state === 'off') return
    let live = true
    void (async () => {
      if (state === 'asked') return void runAutoLocation()
      // First time on this device: explain in one sentence before the browser asks.
      const perm = await permissionState()
      if (!live) return
      if (perm === 'granted') void runAutoLocation()
      else if (perm === 'denied') setLocationState('off', 'denied')
      else setAskLocation(true)
    })()
    return () => {
      live = false
    }
    // Only when the editor opens for a new entry.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Body-first: the cursor is in the text as soon as the editor opens (at the end).
  useEffect(() => {
    const el = bodyRef.current
    if (!el) return
    el.focus({ preventScroll: true })
    el.setSelectionRange(el.value.length, el.value.length)
  }, [])

  // The background thumbnail job leaves this entry alone while it is being edited.
  useEffect(() => c.registerEditing(initial.id), [c, initial.id])

  // Save when leaving the page, hiding the app, or locking.
  useEffect(() => {
    const unregister = c.registerFlush(save)
    const onHide = () => {
      if (document.visibilityState === 'hidden') void save()
    }
    document.addEventListener('visibilitychange', onHide)
    window.addEventListener('pagehide', onHide)
    return () => {
      unregister()
      document.removeEventListener('visibilitychange', onHide)
      window.removeEventListener('pagehide', onHide)
      void save()
    }
  }, [c, save])

  // Another device changed this entry and we have no unsaved typing: show their version.
  const stored = session.entries.get(initial.id)
  useEffect(() => {
    if (stored && stored.updatedAt !== baseRef.current && !dirtyRef.current) {
      baseRef.current = stored.updatedAt
      draftRef.current = stored
      setDraft(stored)
    }
  }, [stored])

  /**
   * Puts an attachment into the entry. If the editor was closed while the file was still being
   * encrypted, it goes into the entry as it is stored now, or is dropped with a deleted entry.
   */
  const placeAttachment = async (att: Attachment) => {
    if (!mountedRef.current && savedOnceRef.current && !goneRef.current) {
      await c.flushEditors()
      const now = session.entries.get(initial.id)
      if (now) {
        const updatedAt = new Date().toISOString()
        await session.save({ ...now, attachments: [...now.attachments, att], updatedAt })
        return
      }
      goneRef.current = true
    }
    if (goneRef.current) {
      await session.releaseAttachment(att)
      return
    }
    update({ attachments: [...draftRef.current.attachments, att] })
    await save()
  }

  const addFiles = (files: File[]) => {
    if (!files.length) return
    setError(null)
    const jobs = files.map((file) => ({ file, id: ++jobRef.current }))
    setEncrypting((cur) => [
      ...cur,
      ...jobs.map(({ file, id }) => ({ id, name: file.name, done: 0, total: file.size })),
    ])
    const run = async () => {
      for (const { file, id } of jobs) {
        try {
          if (goneRef.current || session.locked) return
          const att = await c.attachFile(file, (done, total) =>
            setEncrypting((cur) => cur.map((x) => (x.id === id ? { ...x, done, total } : x))),
          )
          await placeAttachment(att)
        } catch (e) {
          setError(`${file.name}: ${(e as Error).message}`)
        } finally {
          setEncrypting((cur) => cur.filter((x) => x.id !== id))
        }
      }
    }
    attachingRef.current = attachingRef.current.then(run)
  }

  const dragging = useIncomingFiles(editorRef, (files, folders) => {
    addFiles(files)
    if (folders) setError("Folders can't be added. Open the folder and drop the files instead.")
  })

  /** A kept recording or photo: encrypted on the device and queued like any attachment. */
  const keepRecording = async (file: File) => {
    const att = await c.attachFile(file)
    update({ attachments: [...draftRef.current.attachments, att] })
    await save()
  }

  const removeAttachment = async (a: Attachment) => {
    if (!confirm(`Remove ${a.name} from this entry?`)) return
    update({ attachments: draftRef.current.attachments.filter((x) => x.fileId !== a.fileId) })
    await save()
    await session.releaseAttachment(a)
  }

  const remove = async () => {
    if (!savedOnceRef.current) {
      drafts.delete(draft.id)
      dirtyRef.current = false
      goneRef.current = true
      navigate({ name: 'day', date: draft.date }, true)
      return
    }
    if (!confirmDelete()) return
    goneRef.current = true
    await save() // so Undo brings back the last words too
    dirtyRef.current = false
    deleteWithUndo(c, draft.id)
    navigate({ name: 'day', date: draft.date }, true)
  }

  const done = async () => {
    // Files still being encrypted finish first (their progress is on screen).
    setFinishing(true)
    let waiting
    do {
      waiting = attachingRef.current
      await waiting
    } while (waiting !== attachingRef.current)
    if (!mountedRef.current) return
    setFinishing(false)
    await save()
    if (savedOnceRef.current) navigate({ name: 'entry', id: draft.id, edit: false }, true)
    else navigate({ name: 'day', date: draft.date }, true)
  }

  // ⌘/Ctrl+Enter and Esc (from the Shell): save and close.
  const doneRef = useRef(done)
  useEffect(() => {
    doneRef.current = done
  })
  useEffect(() => {
    const onSave = () => void doneRef.current()
    window.addEventListener(SAVE_EVENT, onSave)
    return () => window.removeEventListener(SAVE_EVENT, onSave)
  }, [])
  useKeyboardInset()

  const status =
    state === 'new'
      ? 'Saves automatically'
      : state === 'pending' || state === 'saving'
        ? 'Saving…'
        : state === 'error'
          ? 'Not saved'
          : c.sync?.status.pendingEntries
            ? 'Saved on this device'
            : 'Saved'

  const mood = MOODS.find((m) => m.value === draft.mood)
  const mod = modKey()

  return (
    <div className="editor" ref={editorRef}>
      {dragging && (
        <div className="drop-hint" aria-hidden="true">
          <span>
            <Icon name="paperclip" size={18} /> Drop to add to this entry
          </span>
        </div>
      )}
      {!wide && <h1 className="sr-only">{state === 'new' ? 'New entry' : 'Edit entry'}</h1>}
      <PageBar
        inline={wide}
        heading={false}
        title={
          <span className={`save-state ${state}`} aria-live="polite">
            <Icon
              name={state === 'error' ? 'alert' : state === 'saved' ? 'check' : 'edit'}
              size={15}
            />
            {status}
          </span>
        }
        actions={
          <>
            <IconButton
              icon="trash"
              label={state === 'new' ? 'Discard' : 'Delete entry'}
              className="danger"
              onClick={() => void remove()}
            />
            <button
              className="primary small"
              onClick={() => void done()}
              disabled={finishing}
              data-tip={`Save and close (${mod}+Enter)`}
              data-tip-end=""
            >
              {finishing && encrypting.length ? 'Finishing…' : 'Done'}
            </button>
          </>
        }
      />
      <div className="doc editor-doc">
        <div className="meta-chips chips" aria-label="Entry details" role="group">
          <span className="pop-anchor">
            <Chip
              icon="calendar"
              onClick={() => setPop(pop === 'date' ? null : 'date')}
              expanded={pop === 'date'}
              testId="date-chip"
            >
              <span className="sr-only">Date: </span>
              {shortDate(draft.date)}
            </Chip>
            {pop === 'date' && (
              <Popover label="Entry date" onClose={() => setPop(null)}>
                <input
                  type="date"
                  value={draft.date}
                  onChange={(e) => e.target.value && update({ date: e.target.value })}
                  aria-label="Date"
                />
                <p className="hint">Moves the entry to another day; the time stays.</p>
              </Popover>
            )}
          </span>
          <span className="pop-anchor">
            <Chip
              icon={mood ? undefined : 'smile'}
              empty={!mood}
              onClick={() => setPop(pop === 'mood' ? null : 'mood')}
              expanded={pop === 'mood'}
            >
              {mood ? (
                <>
                  <span className="sr-only">Mood: </span>
                  <span aria-hidden="true">{mood.emoji}</span> {mood.label}
                </>
              ) : (
                'Mood'
              )}
            </Chip>
            {pop === 'mood' && (
              <Popover label="Mood" onClose={() => setPop(null)}>
                <div className="mood-picker" role="radiogroup" aria-label="Mood">
                  {MOODS.map((m) => (
                    <button
                      key={m.value}
                      role="radio"
                      aria-checked={draft.mood === m.value}
                      className={draft.mood === m.value ? 'selected' : ''}
                      onClick={() => {
                        update({ mood: draft.mood === m.value ? null : m.value })
                        setPop(null)
                      }}
                    >
                      <span className="mood-emoji" aria-hidden="true">
                        {m.emoji}
                      </span>
                      <span className="mood-label">{m.label}</span>
                    </button>
                  ))}
                </div>
              </Popover>
            )}
          </span>
          <span className="pop-anchor">
            <Chip
              icon="tag"
              empty={!draft.tags.length}
              onClick={() => setPop(pop === 'tags' ? null : 'tags')}
              expanded={pop === 'tags'}
            >
              {draft.tags.length ? (
                <>
                  <span className="sr-only">Tags: </span>
                  {draft.tags.map((t) => `#${t}`).join(' ')}
                </>
              ) : (
                'Tags'
              )}
            </Chip>
            {pop === 'tags' && (
              <Popover label="Tags" onClose={() => setPop(null)} className="tags-pop">
                <TagEditor
                  tags={draft.tags}
                  known={knownTags}
                  onChange={(tags) => update({ tags })}
                />
              </Popover>
            )}
          </span>
          <span className="loc-line">
            <LocationChip
              location={draft.location}
              busy={locating}
              onEdit={() => setLocOpen(true)}
            />
          </span>
          <AttachmentChip n={draft.attachments.length} />
        </div>
        {askLocation && (
          <Banner
            icon="pin"
            className="note loc-ask"
            actions={
              <>
                <button
                  className="primary small"
                  onClick={() => {
                    setAskLocation(false)
                    setLocationState('asked')
                    void runAutoLocation()
                  }}
                >
                  Add my location
                </button>
                <button
                  className="ghost small"
                  onClick={() => {
                    setAskLocation(false)
                    setLocationState('off', 'declined')
                  }}
                >
                  Not now
                </button>
              </>
            }
          >
            <p>
              Vault Diary can note where you write each new entry; the place is stored only inside
              your encrypted entry, never sent anywhere.
            </p>
          </Banner>
        )}
        {locOpen && (
          <LocationSheet
            location={draft.location}
            onChange={(l) => setLocation(l)}
            onClose={() => setLocOpen(false)}
          />
        )}
        <textarea
          className="title-input"
          rows={1}
          // Shown greyed out; used as the title if you leave it empty.
          placeholder={defaultTitle(draft.date, entryNumber(draft))}
          value={draft.title}
          // One line: Enter moves on to the text instead of adding a line break.
          onChange={(e) => update({ title: e.target.value.replace(/\n/g, ' ') })}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              bodyRef.current?.focus()
            }
          }}
          aria-label="Title"
          enterKeyHint="next"
        />
        <textarea
          ref={bodyRef}
          className="body-input"
          placeholder="What happened today?"
          value={draft.body}
          onChange={(e) => update({ body: e.target.value })}
          aria-label="Entry text"
          aria-describedby="md-hint"
        />
        <p id="md-hint" className="sr-only">
          Markdown works: **bold**, _italic_, - lists, # headings. Done shows it formatted.
        </p>
        <AttachmentList
          attachments={draft.attachments}
          onRemove={(a) => void removeAttachment(a)}
        />
        {encrypting.map((x) => (
          <div key={x.id} className="encrypting">
            <span>Encrypting {x.name}…</span>
            <ProgressBar value={x.done} max={x.total} />
          </div>
        ))}
        <ErrorNote message={error} onClose={() => setError(null)} />
      </div>
      {recording && (
        <RecordSheet
          mode={recording}
          entry={{ id: draft.id, date: draft.date }}
          onKeep={keepRecording}
          onClose={() => setRecording(null)}
        />
      )}
      <div className="editor-toolbar" role="toolbar" aria-label="Add to entry">
        {canRecord() && (
          <>
            <button type="button" className="tool" onClick={() => setRecording('photo')}>
              <Icon name="camera" />
              <span className="tool-label">Photo</span>
            </button>
            <button type="button" className="tool" onClick={() => setRecording('video')}>
              <Icon name="video" />
              <span className="tool-label">Video</span>
            </button>
            <button type="button" className="tool" onClick={() => setRecording('audio')}>
              <Icon name="mic" />
              <span className="tool-label">Voice note</span>
            </button>
          </>
        )}
        <button type="button" className="tool" onClick={() => fileRef.current?.click()}>
          <Icon name="paperclip" />
          <span className="tool-label">Attach files</span>
        </button>
        <span
          className="tool-hint"
          data-tip="**bold**  _italic_  - lists  # headings"
          data-tip-end=""
          aria-hidden="true"
        >
          Markdown
        </span>
        <input
          ref={fileRef}
          type="file"
          multiple
          hidden
          onChange={(e) => {
            addFiles([...(e.target.files ?? [])])
            e.target.value = ''
          }}
        />
      </div>
    </div>
  )
}
