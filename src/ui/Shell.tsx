import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { formatBytes } from '../lib/download'
import { Banner, IconButton, Toasts, UpdateBanner } from './components'
import { TopBarSlot } from './topBarSlot'
import { useController } from './controllerContext'
import { EntryMenuHost } from './EntryMenu'
import { Icon, type IconName } from './icons'
import { Logo } from './Gate'
import { RecoveryReminder, RecoveryWordsSheet } from './RecoveryWords'
import { href, navigate, type Route } from './router'
import {
  getListOrder,
  isTyping,
  modalOpen,
  modKey,
  requestSearchFocus,
  SAVE_EVENT,
  SHORTCUTS,
} from './shortcuts'
import { useWide } from './useMedia'

/** Sync state as one small icon in the top bar (label in the tooltip and for screen readers). */
function SyncStatus() {
  const c = useController()
  const s = c.sync?.status
  const uploads = c.uploads.items().length
  let label = 'Synced'
  let tone = 'ok'
  let icon: IconName = 'cloudOk'
  if (!c.online) {
    label = 'Offline'
    tone = 'warn'
    icon = 'cloudOff'
  } else if (!s || s.state === 'needs-auth') {
    label = 'Not connected'
    tone = 'warn'
    icon = 'cloudOff'
  } else if (s.state === 'syncing') {
    label = s.downloading ? `Syncing ${s.downloading.done}/${s.downloading.total}` : 'Syncing…'
    tone = 'busy'
    icon = 'sync'
  } else if (s.state === 'error') {
    label = 'Sync error'
    tone = 'error'
    icon = 'alert'
  } else if (s.pendingEntries || uploads) {
    label = `${s.pendingEntries + uploads} to upload`
    tone = 'busy'
    icon = 'cloudUp'
  }
  const detail = !c.online ? `${label}: changes are kept on this device and sync later` : label
  return (
    <a
      className={`badge sync sync-${tone}${icon === 'sync' ? ' sync-spin' : ''}`}
      href={href({ name: 'settings' })}
      data-tip={detail}
      data-tip-end=""
    >
      <Icon name={icon} />
      <span className="sr-only">{label}</span>
    </a>
  )
}

/** Offers to recover a recording left over from a crash, a closed tab or a lock. */
function RecordingRecovery() {
  const c = useController()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)
  const rec = c.pendingRecordings[0]
  if (!rec || c.readOnly || hidden) return null
  const secs = Math.round(rec.durationMs / 1000)
  const what = rec.kind === 'audio' ? 'voice note' : 'video'
  const recover = async () => {
    setBusy(true)
    setError(null)
    try {
      const entryId = await c.recoverRecording(rec.id)
      navigate({ name: 'entry', id: entryId, edit: false })
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const discard = async () => {
    if (!confirm(`Throw away this unfinished ${what}? It can't be recovered afterwards.`)) return
    await c.discardRecording(rec.id)
  }
  return (
    <Banner
      icon="mic"
      onDismiss={() => setHidden(true)}
      dismissLabel="Later"
      actions={
        <>
          <button className="primary small" onClick={() => void recover()} disabled={busy}>
            {busy ? 'Recovering…' : 'Recover'}
          </button>
          <button className="ghost small" onClick={() => void discard()} disabled={busy}>
            Discard
          </button>
        </>
      }
    >
      An unfinished {what} from {new Date(rec.startedAt).toLocaleString()} ({Math.floor(secs / 60)}:
      {String(secs % 60).padStart(2, '0')}, {formatBytes(rec.bytes)}) wasn't saved.
      {error && ` ${error}`}
    </Banner>
  )
}

/** Banners are only for things to act on; plain status (offline, synced) is the sync icon. */
function Banners() {
  const c = useController()
  const s = c.sync?.status
  const [authLater, setAuthLater] = useState(false)
  const needsAuth = c.online && (!c.auth.hasToken() || s?.state === 'needs-auth') && !authLater
  return (
    <div className="banners">
      <UpdateBanner />
      <RecordingRecovery />
      {needsAuth && (
        <Banner
          icon="cloudOff"
          onDismiss={() => setAuthLater(true)}
          dismissLabel="Later"
          actions={
            <button
              className="primary small"
              onClick={() => void c.signIn()}
              disabled={!c.auth.ready}
            >
              Continue
            </button>
          }
        >
          Google Drive needs you to sign in again to sync.
        </Banner>
      )}
      {c.error && (
        <Banner icon="alert" tone="error" onDismiss={() => c.clearError()} role="alert">
          {c.error}
        </Banner>
      )}
    </div>
  )
}

type Tab = { route: Route; label: string; icon: IconName; match: Route['name'][] }

function tabs(wide: boolean): Tab[] {
  return [
    {
      route: { name: 'day', date: null },
      label: 'Today',
      icon: 'today',
      // On desktop an entry opens beside the Timeline list, so it belongs to the Timeline.
      match: wide ? ['day'] : ['day', 'entry', 'new'],
    },
    {
      route: { name: 'timeline', tag: null },
      label: 'Timeline',
      icon: 'timeline',
      match: wide ? ['timeline', 'places', 'entry', 'new'] : ['timeline', 'places'],
    },
    {
      route: { name: 'insights', month: null, day: null },
      label: 'Insights',
      icon: 'insights',
      match: ['insights'],
    },
    {
      route: { name: 'settings' },
      label: 'Settings',
      icon: 'settings',
      match: ['settings', 'templates'],
    },
  ]
}

function ShortcutSheet({ onClose }: { onClose: () => void }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' || e.key === '?') {
        e.preventDefault()
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])
  const mod = modKey()
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div
        className="sheet shortcut-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby="kbd-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-head">
          <h2 id="kbd-title">Keyboard shortcuts</h2>
          <IconButton icon="close" label="Close" onClick={onClose} tip={false} autoFocus />
        </div>
        <dl className="kbd-list">
          {SHORTCUTS.map((s) => (
            <div key={s.label}>
              <dt>
                {s.keys.map((k) => (
                  <kbd key={k}>{k === 'Mod' ? mod : k}</kbd>
                ))}
              </dt>
              <dd>{s.label}</dd>
            </div>
          ))}
        </dl>
        <p className="hint">Single-key shortcuts are off while you type.</p>
      </div>
    </div>
  )
}

/** The current entry id, if the route shows one. */
function routeEntry(route: Route): string | null {
  if (route.name === 'entry') return route.id
  if (route.name === 'insights') return route.entry ?? null
  return null
}

function useShortcuts(route: Route, wide: boolean, openHelp: () => void) {
  const c = useController()
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return
      const mod = e.metaKey || e.ctrlKey
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key
      if (mod && !e.altKey && key === 'l') {
        e.preventDefault()
        void c.lock()
        return
      }
      if (modalOpen()) return
      const editing = route.name === 'entry' && route.edit
      if ((mod && key === 'Enter') || (key === 'Escape' && editing)) {
        if (editing) {
          e.preventDefault()
          window.dispatchEvent(new Event(SAVE_EVENT))
        }
        return
      }
      if (key === 'Escape') {
        if (isTyping(e.target)) {
          ;(e.target as HTMLElement).blur()
          return
        }
        if (route.name === 'entry') {
          e.preventDefault()
          if (wide) navigate({ name: 'timeline', tag: null })
          else history.back()
        } else if (route.name === 'insights' && route.day) {
          // the open entry closes back to its day; the day closes back to the month
          e.preventDefault()
          navigate(
            route.entry
              ? { name: 'insights', month: route.month, day: route.day }
              : { name: 'insights', month: route.month, day: null },
          )
        }
        return
      }
      if (mod || e.altKey || isTyping(e.target)) return
      if (key === '?') {
        e.preventDefault()
        openHelp()
      } else if (key === 'n' && !c.readOnly) {
        e.preventDefault()
        navigate({ name: 'new', date: null })
      } else if (key === '/') {
        e.preventDefault()
        if (route.name !== 'timeline' && !(wide && route.name === 'entry'))
          navigate({ name: 'timeline', tag: null })
        requestSearchFocus()
      } else if (key === 'j' || key === 'k') {
        const order = getListOrder()
        if (!order.length) return
        const cur = routeEntry(route)
        const i = cur ? order.indexOf(cur) : -1
        const next = key === 'j' ? (i < 0 ? 0 : i + 1) : i < 0 ? 0 : i - 1
        if (next < 0 || next >= order.length) return
        e.preventDefault()
        navigate(
          route.name === 'insights' && route.day
            ? { name: 'insights', month: route.month, day: route.day, entry: order[next] }
            : { name: 'entry', id: order[next], edit: false },
          cur !== null,
        )
        requestAnimationFrame(() =>
          document
            .querySelector(`[data-entry-id="${order[next]}"]`)
            ?.scrollIntoView({ block: 'nearest' }),
        )
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [c, route, wide, openHelp])
}

/** Phone: the floating "New entry" button is shown on these screens. */
const FAB_ROUTES: Route['name'][] = ['day', 'timeline', 'insights', 'places']

/** The stronger recovery-words reminder only appears here, never over writing or reading. */
const HOME_ROUTES: Route['name'][] = ['day', 'timeline', 'insights']

/**
 * A file dropped where nothing takes it would replace the app with that file (and lock the
 * diary): ignore it instead. The editor handles its own drops first (see useIncomingFiles).
 */
function useNoStrayDrops() {
  useEffect(() => {
    const ignore = (e: DragEvent) => {
      if (e.defaultPrevented || !e.dataTransfer?.types.includes('Files')) return
      e.preventDefault()
      e.dataTransfer.dropEffect = 'none'
    }
    window.addEventListener('dragover', ignore)
    window.addEventListener('drop', ignore)
    return () => {
      window.removeEventListener('dragover', ignore)
      window.removeEventListener('drop', ignore)
    }
  }, [])
}

export function Shell({ route, children }: { route: Route; children: ReactNode }) {
  const c = useController()
  const wide = useWide()
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const [help, setHelp] = useState(false)
  useShortcuts(route, wide, () => setHelp(true))
  useNoStrayDrops()
  const newDate =
    route.name === 'day' ? route.date : route.name === 'insights' ? (route.day ?? null) : null
  const split = wide && ['entry', 'timeline', 'new', 'insights'].includes(route.name)
  const editing = route.name === 'entry' && route.edit
  return (
    <div className={`shell${editing ? ' is-editing' : ''}${split ? ' has-split' : ''}`}>
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <nav className="nav" aria-label="Main">
        <a className="nav-brand" href={href({ name: 'day', date: null })}>
          <Logo size={24} />
          <span className="nav-label">Vault Diary</span>
        </a>
        {!c.readOnly && (
          <a
            className="nav-new"
            href={href({ name: 'new', date: newDate })}
            data-tip="New entry (N)"
            aria-label="New entry"
          >
            <Icon name="plus" />
            <span className="nav-label">New entry</span>
          </a>
        )}
        <div className="nav-tabs">
          {tabs(wide).map((t) => {
            const on = t.match.includes(route.name)
            return (
              <a
                key={t.label}
                href={href(t.route)}
                className={on ? 'active' : ''}
                aria-current={on ? 'page' : undefined}
                data-tip={t.label}
              >
                <span className="nav-icon">
                  <Icon name={t.icon} />
                </span>
                <span className="nav-label">{t.label}</span>
              </a>
            )
          })}
        </div>
        <button
          type="button"
          className="nav-help"
          onClick={() => setHelp(true)}
          aria-label="Keyboard shortcuts"
          data-tip="Keyboard shortcuts (?)"
        >
          <Icon name="keyboard" />
          <span className="nav-label">Shortcuts</span>
        </button>
      </nav>
      <div className="main-col">
        <header className="topbar">
          <TopBarSlot.Provider value={null}>
            <div className="topbar-slot" ref={setSlot} />
          </TopBarSlot.Provider>
          <span className="topbar-brand">
            <Logo size={20} />
            Vault Diary
          </span>
          <div className="topbar-status">
            {c.readOnly && (
              <span className="pill" data-tip="Read-only copy: you can read and download, not edit">
                Read-only
              </span>
            )}
            <SyncStatus />
            <IconButton
              icon="lock"
              label="Lock now"
              onClick={() => void c.lock()}
              shortcut={`${modKey()}+L`}
              className="tip-end"
            />
          </div>
        </header>
        <Banners />
        <main
          id="main"
          className={`content route-${route.name}${split ? ' content-split' : ''}`}
          tabIndex={-1}
        >
          <TopBarSlot.Provider value={slot}>{children}</TopBarSlot.Provider>
          {!c.readOnly && FAB_ROUTES.includes(route.name) && (
            <a className="fab" href={href({ name: 'new', date: newDate })} aria-label="New entry">
              <Icon name="plus" size={24} />
            </a>
          )}
        </main>
      </div>
      <Toasts />
      <EntryMenuHost />
      {c.recoverySheetOpen && <RecoveryWordsSheet />}
      {HOME_ROUTES.includes(route.name) && <RecoveryReminder />}
      {help && <ShortcutSheet onClose={() => setHelp(false)} />}
    </div>
  )
}
