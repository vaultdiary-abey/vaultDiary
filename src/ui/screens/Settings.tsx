import { useState, type FormEvent, type MouseEvent } from 'react'
import type { StorageReport } from '../../core/controller'
import {
  AUTO_LOCK_CHOICES,
  getAutoLockMinutes,
  getMaxVideoMinutes,
  MAX_VIDEO_CHOICES,
  setMaxVideoMinutes,
  getTheme,
  getAccent,
  getDots,
  setAccent,
  setDots,
  ACCENTS,
  type Accent,
  getNudgeTime,
  setAutoLockMinutes,
  setNudgeTime,
  DEFAULT_NUDGE_TIME,
  setTheme,
  type Theme,
  getTimelinePlant,
  setTimelinePlant,
  getLocationState,
  getLocationOffReason,
  setLocationState,
} from '../../core/prefs'
import { passphraseProblem } from '../../crypto/vault'
import { formatBytes } from '../../lib/download'
import { Card, ErrorNote, PageBar, PassphraseInput, Spinner } from '../components'
import { Icon, type IconName } from '../icons'
import { useController } from '../controllerContext'
import { liveTemplates, setAddLocation, setShowPrompts } from '../../model/settings'
import { geolocationAvailable } from '../../location/locate'
import { IPHONE_LOCATION_HELP } from '../Location'
import { Places } from './Places'
import { href } from '../router'
import { Passkeys } from './Passkeys'
import { ExportCard } from './Export'
import { ViewCopies } from './ViewCopies'
import { BackupProgress, BackupReminder } from '../Reminders'
import { useBackup, useLastBackup } from '../useBackup'
import { UploadsList } from './UploadsList'

function Preferences() {
  const [minutes, setMinutes] = useState(getAutoLockMinutes)
  const [theme, setThemeState] = useState<Theme>(getTheme)
  const [maxVideo, setMaxVideo] = useState(getMaxVideoMinutes)
  const [accent, setAccentState] = useState<Accent>(getAccent)
  const [dots, setDotsState] = useState(getDots)
  const [plant, setPlantState] = useState(getTimelinePlant)
  const [nudge, setNudge] = useState(getNudgeTime)
  const [lastNudgeTime, setLastNudgeTime] = useState(nudge === 'off' ? DEFAULT_NUDGE_TIME : nudge)
  const changeNudge = (value: string) => {
    setNudge(value)
    setNudgeTime(value)
    if (value !== 'off') setLastNudgeTime(value)
  }
  return (
    <>
      <Card id="set-appearance">
        <h2>Appearance</h2>
        <p className="hint card-intro">Only on this device.</p>
        <div className="field setting">
          <label htmlFor="theme">Theme</label>
          <select
            id="theme"
            value={theme}
            onChange={(e) => {
              const t = e.target.value as Theme
              setThemeState(t)
              setTheme(t)
            }}
          >
            <option value="system">Match system</option>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
          </select>
        </div>
        <fieldset className="field accent-picker">
          <legend>Colour</legend>
          <div className="swatches">
            {ACCENTS.map((a) => (
              <label key={a.id} className="swatch" data-accent-swatch={a.id}>
                <input
                  type="radio"
                  name="accent"
                  value={a.id}
                  checked={accent === a.id}
                  onChange={() => {
                    setAccentState(a.id)
                    setAccent(a.id)
                  }}
                />
                <span className="swatch-dot" aria-hidden="true" />
                <span className="swatch-label">{a.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="field">
          <label className="check switch">
            <input
              type="checkbox"
              checked={dots}
              onChange={(e) => {
                setDotsState(e.target.checked)
                setDots(e.target.checked)
              }}
            />{' '}
            Dotted background
          </label>
        </div>
        <div className="field">
          <label className="check switch">
            <input
              type="checkbox"
              checked={plant}
              onChange={(e) => {
                setPlantState(e.target.checked)
                setTimelinePlant(e.target.checked)
              }}
            />{' '}
            Timeline plant
          </label>
          <p className="hint">
            A pothos that grows along the Timeline as you write. Decoration only; nothing is stored.
          </p>
        </div>
      </Card>
      <Card id="set-device">
        <h2>This device</h2>
        <div className="field setting">
          <label htmlFor="autolock">Lock after being idle for</label>
          <select
            id="autolock"
            value={minutes}
            onChange={(e) => {
              const n = Number(e.target.value)
              setMinutes(n)
              setAutoLockMinutes(n)
            }}
          >
            {AUTO_LOCK_CHOICES.map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? 'minute' : 'minutes'}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label className="check switch">
            <input
              type="checkbox"
              checked={nudge !== 'off'}
              onChange={(e) => changeNudge(e.target.checked ? lastNudgeTime : 'off')}
            />{' '}
            Remind me to write when I open the app
          </label>
          {nudge !== 'off' && (
            <div className="setting sub-setting">
              <label htmlFor="nudgetime">If there's no entry yet after</label>
              <input
                id="nudgetime"
                type="time"
                value={nudge}
                onChange={(e) => e.target.value && changeNudge(e.target.value)}
              />
            </div>
          )}
          <p className="hint">A gentle banner on the Today view. No notifications are sent.</p>
        </div>
        <div className="field setting">
          <label htmlFor="maxvideo">Longest video to record</label>
          <select
            id="maxvideo"
            value={maxVideo}
            onChange={(e) => {
              const n = Number(e.target.value)
              setMaxVideo(n)
              setMaxVideoMinutes(n)
            }}
          >
            {MAX_VIDEO_CHOICES.map((n) => (
              <option key={n} value={n}>
                {n} {n === 1 ? 'minute' : 'minutes'}
              </option>
            ))}
          </select>
          <p className="hint">
            Recording stops by itself at this length. Video is roughly 20 MB a minute.
          </p>
        </div>
      </Card>
    </>
  )
}

function ChangePassphrase() {
  const c = useController()
  const [current, setCurrent] = useState('')
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [done, setDone] = useState(false)
  const problem = p1 ? passphraseProblem(p1) : null

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (problem || p1 !== p2) return
    setBusy(true)
    setError(null)
    setDone(false)
    try {
      await c.changePassphrase(current, p1)
      setCurrent('')
      setP1('')
      setP2('')
      setDone(true)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Card id="set-passphrase">
      <h2>Change passphrase</h2>
      <p className="muted small">
        Only the key wrapper in vault.json changes; your entries are not re-encrypted. Your recovery
        words and passkeys keep working.
      </p>
      <form className="stack" onSubmit={submit}>
        <PassphraseInput
          id="cp0"
          label="Current passphrase"
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
        />
        <PassphraseInput
          id="cp1"
          label="New passphrase"
          value={p1}
          onChange={setP1}
          autoComplete="new-password"
        />
        {problem && <p className="hint warn">{problem}</p>}
        <PassphraseInput
          id="cp2"
          label="Repeat new passphrase"
          value={p2}
          onChange={setP2}
          autoComplete="new-password"
        />
        {p2 && p1 !== p2 && <p className="hint warn">The two passphrases don't match.</p>}
        <ErrorNote message={error} onClose={() => setError(null)} />
        {done && (
          <p className="note note-ok">
            Passphrase changed. Other devices pick it up when they sync.
          </p>
        )}
        {busy ? (
          <Spinner label="Re-wrapping your key…" />
        ) : (
          <button
            className="primary"
            type="submit"
            disabled={!current || !p1 || !!problem || p1 !== p2}
          >
            Change passphrase
          </button>
        )}
      </form>
    </Card>
  )
}

function Storage() {
  const c = useController()
  const [report, setReport] = useState<StorageReport | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const check = async () => {
    setBusy(true)
    setError(null)
    try {
      setReport(await c.storageReport())
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <Card id="set-storage">
      <h2>Storage</h2>
      {report && (
        <dl className="facts">
          <dt>Vault in Google Drive</dt>
          <dd>
            {formatBytes(report.driveBytes)} ({report.entryCount} entries, {report.fileCount} files)
          </dd>
          {report.quotaUsage !== null && (
            <>
              <dt>Your whole Google storage</dt>
              <dd>
                {formatBytes(report.quotaUsage)}
                {report.quotaLimit ? ` of ${formatBytes(report.quotaLimit)}` : ''}
              </dd>
            </>
          )}
          {report.localBytes !== null && (
            <>
              <dt>Offline copy on this device</dt>
              <dd>{formatBytes(report.localBytes)}</dd>
            </>
          )}
        </dl>
      )}
      <ErrorNote message={error} onClose={() => setError(null)} />
      {busy ? (
        <Spinner label="Checking…" />
      ) : (
        <button className="ghost" onClick={() => void check()}>
          {report ? 'Check again' : 'Check storage used'}
        </button>
      )}
    </Card>
  )
}

function Backup() {
  const c = useController()
  const { progress, error, setError, run } = useBackup()
  const last = useLastBackup()
  return (
    <Card id="set-backup">
      <h2 id="backup">Backup and recovery</h2>
      <p className="muted small">
        The backup is a zip of your whole vault exactly as stored in Drive — still encrypted,
        including vault.json. Open it later with the recovery tool, your passphrase or recovery
        words. Google Drive doesn't show Vault Diary's files, so this backup is how you keep your
        own copy.
      </p>
      <p className="small" data-testid="last-backup">
        {last
          ? `Last encrypted backup: ${new Date(last).toLocaleDateString(undefined, { dateStyle: 'medium' })}`
          : 'No encrypted backup made yet.'}
      </p>
      {progress ? (
        <BackupProgress progress={progress} />
      ) : (
        <button className="primary" onClick={() => void run()} disabled={!c.online}>
          Download encrypted backup (.zip)
        </button>
      )}
      <ErrorNote message={error} onClose={() => setError(null)} />
      <p>
        <a href="./recovery.html" download>
          Download the offline recovery tool (recovery.html)
        </a>
      </p>
    </Card>
  )
}

function Writing() {
  const c = useController()
  const session = c.session
  if (!session || c.readOnly) return null
  const n = liveTemplates(session.settings).length
  return (
    <Card id="set-writing">
      <h2>Templates and prompts</h2>
      <p className="small">
        {n ? `${n} template${n === 1 ? '' : 's'}.` : 'No templates yet.'}{' '}
        <a href={href({ name: 'templates', edit: null })}>Manage templates</a>
      </p>
      <label className="check switch">
        <input
          type="checkbox"
          checked={session.settings.showPrompts.value}
          onChange={(e) =>
            void session.saveSettings(setShowPrompts(session.settings, e.target.checked))
          }
        />
        Show a writing prompt on the Today page
      </label>
      <p className="hint">Templates and this choice sync to your other devices, encrypted.</p>
    </Card>
  )
}

const OFF_REASONS = {
  denied: 'The browser was refused permission to use your location.',
  timeout: "The last try couldn't find your location in time.",
  unavailable: "This device couldn't provide a location.",
  declined: 'You chose "Not now" when asked.',
} as const

function LocationSettings() {
  const c = useController()
  const session = c.session
  const [state, setState] = useState(getLocationState)
  const reason = getLocationOffReason()
  if (!session || c.readOnly) return null
  const on = session.settings.addLocation.value
  return (
    <Card id="set-location">
      <h2>Location</h2>
      <label className="check switch">
        <input
          type="checkbox"
          checked={on}
          onChange={(e) =>
            void session.saveSettings(setAddLocation(session.settings, e.target.checked))
          }
        />
        Add location to new entries
      </label>
      <p className="hint">
        Only new entries for today, once, when you start writing. Worked out on this device (no map
        or lookup service) and stored only inside the encrypted entry. Syncs to your other devices.
      </p>
      {on && !geolocationAvailable() && (
        <p className="note">This browser has no location support.</p>
      )}
      {on && state === 'off' && (
        <div className="note note-warn" data-testid="location-off">
          <p>
            <strong>Location off</strong> on this device. {reason ? OFF_REASONS[reason] : ''}
          </p>
          <p className="small">{IPHONE_LOCATION_HELP}</p>
          <button
            className="ghost small"
            onClick={() => {
              setLocationState('unknown')
              setState('unknown')
            }}
          >
            Try again
          </button>
        </div>
      )}
    </Card>
  )
}

function About() {
  return (
    <Card id="set-about">
      <h2>About</h2>
      <p className="small">
        Vault Diary · format VDV1 · no analytics, no trackers. Everything is encrypted on your
        device before it reaches Google Drive.
      </p>
      <p className="small">
        Place names come from{' '}
        <a href="https://www.geonames.org/" target="_blank" rel="noreferrer noopener">
          GeoNames
        </a>{' '}
        (cities with 1,000+ people), licensed under{' '}
        <a
          href="https://creativecommons.org/licenses/by/4.0/"
          target="_blank"
          rel="noreferrer noopener"
        >
          CC BY 4.0
        </a>
        . The list is part of the app and is searched on your device; nothing is looked up online.
      </p>
      <p className="small">
        <a href={href({ name: 'streamtest' })}>Test video streaming on this device</a>
      </p>
    </Card>
  )
}

function SyncDetails() {
  const c = useController()
  const s = c.sync?.status
  if (!s) return null
  return (
    <Card id="set-sync">
      <h2>Sync</h2>
      <dl className="facts">
        <dt>Google account</dt>
        <dd>{c.account?.email ?? 'Unknown'}</dd>
        <dt>Where your diary is</dt>
        <dd>In a hidden, private area of your own Google Drive that only Vault Diary can use.</dd>
        <dt>Last synced</dt>
        <dd>
          {s.lastSyncedAt ? new Date(s.lastSyncedAt).toLocaleString() : 'Not yet on this visit'}
        </dd>
        <dt>Entries waiting to upload</dt>
        <dd>{s.pendingEntries}</dd>
      </dl>
      <p className="muted small" data-testid="delete-hidden-help">
        To delete it: Google Drive → Settings → Manage apps → Vault Diary → Options → Delete hidden
        app data.
      </p>
      {s.error && <ErrorNote message={s.error} />}
      {s.problems.length > 0 && (
        <details>
          <summary>{s.problems.length} problem(s) during the last sync</summary>
          <ul className="small">
            {s.problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        </details>
      )}
      <UploadsList />
      <button className="ghost" onClick={() => c.syncNow()} disabled={!c.online}>
        Sync now
      </button>
    </Card>
  )
}

function DangerZone() {
  const c = useController()
  const forget = async () => {
    const pending = (c.sync?.status.pendingEntries ?? 0) + c.uploads.items().length
    const warning = pending
      ? `${pending} change(s) have not reached Google Drive yet and will be LOST. `
      : ''
    if (
      !confirm(
        `${warning}Remove the vault from this browser? Your Google Drive copy is not touched.`,
      )
    )
      return
    await c.forgetDevice()
  }
  return (
    <Card id="set-remove" className="danger-card">
      <h2>Remove from this device</h2>
      <p className="muted small">
        Deletes the offline copy from this browser and signs out of Google. Your diary stays in
        Google Drive.
      </p>
      <button className="ghost danger" onClick={() => void forget()}>
        Remove vault from this device
      </button>
    </Card>
  )
}

const SECTIONS: { id: string; label: string; icon: IconName }[] = [
  { id: 'set-appearance', label: 'Appearance', icon: 'sparkle' },
  { id: 'set-device', label: 'This device', icon: 'settings' },
  { id: 'set-writing', label: 'Writing', icon: 'edit' },
  { id: 'set-location', label: 'Location and places', icon: 'pin' },
  { id: 'set-sync', label: 'Sync', icon: 'sync' },
  { id: 'set-security', label: 'Passkeys and passphrase', icon: 'lock' },
  { id: 'set-storage', label: 'Storage', icon: 'cloudOk' },
  { id: 'set-backup', label: 'Backup and export', icon: 'download' },
  { id: 'set-about', label: 'About', icon: 'more' },
]

/** Wide screens: a short index of the sections, so the long page is easy to jump around. */
function SettingsIndex() {
  const go = (e: MouseEvent<HTMLAnchorElement>, id: string) => {
    const el = document.getElementById(id)
    if (!el) return
    e.preventDefault()
    el.scrollIntoView({ block: 'start' })
    const heading = el.querySelector<HTMLElement>('h2')
    if (heading) {
      heading.tabIndex = -1
      heading.focus({ preventScroll: true })
    }
  }
  return (
    <nav className="settings-index" aria-label="Settings sections">
      <ul>
        {SECTIONS.map((s) => (
          <li key={s.id}>
            <a href={href({ name: 'settings' })} onClick={(e) => go(e, s.id)}>
              <Icon name={s.icon} size={16} />
              {s.label}
            </a>
          </li>
        ))}
      </ul>
    </nav>
  )
}

export function Settings() {
  const c = useController()
  return (
    <div className="page settings">
      <PageBar title="Settings" />
      <div className="settings-layout">
        <SettingsIndex />
        <div className="settings-main">
          {c.readOnly && <p className="note">This is a read-only build: editing is turned off.</p>}
          <BackupReminder />
          <Preferences />
          <Writing />
          <LocationSettings />
          <Places />
          <SyncDetails />
          <div id="set-security" className="settings-group">
            <Passkeys />
            {!c.readOnly && <ChangePassphrase />}
          </div>
          <Storage />
          <ViewCopies />
          <Backup />
          <ExportCard />
          <About />
          <DangerZone />
        </div>
      </div>
    </div>
  )
}
