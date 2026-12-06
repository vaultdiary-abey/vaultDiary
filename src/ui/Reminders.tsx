// Today-view extras: "On this day", the evening writing nudge and the backup reminder.
import { useEffect, useState } from 'react'
import { getNudgeDismissedOn, getNudgeTime, setNudgeDismissedOn } from '../core/prefs'
import { today } from '../lib/dates'
import { localDate } from '../model/entry'
import { backupOverdue, daysSince, onThisDay, shouldNudge } from '../model/reminders'
import { Banner, ErrorNote, ProgressBar, Spinner } from './components'
import { Icon } from './icons'
import { useController } from './controllerContext'
import { useBackup, useLastBackup } from './useBackup'
import { itemData } from './itemData'
import { href } from './router'

/** Re-renders every minute, so time-based banners appear without reopening the app. */
function useNow(): Date {
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000)
    const onVisible = () => document.visibilityState === 'visible' && setNow(new Date())
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      clearInterval(t)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [])
  return now
}

/** Earlier years' entries from this date: a compact section of the Today "Start writing" block. */
export function OnThisDay() {
  const c = useController()
  const day = today()
  const groups = onThisDay((c.session?.list() ?? []).map(itemData), day)
  if (!groups.length) return null
  return (
    <section className="start-section on-this-day" aria-labelledby="otd-title">
      <h2 id="otd-title" className="section-label">
        <Icon name="history" size={15} /> On this day
      </h2>
      <ul className="otd-list">
        {groups.flatMap((g) =>
          [...g.items].reverse().map((item) => (
            <li key={item.id}>
              <a href={href({ name: 'entry', id: item.id, edit: false })}>
                <span className="otd-when">
                  {g.yearsAgo === 1 ? '1 year ago' : `${g.yearsAgo} years ago`}
                </span>
                <span className="otd-title">{item.title}</span>
                {item.excerpt && item.excerpt !== item.title && (
                  <span className="otd-excerpt">{item.excerpt}</span>
                )}
              </a>
            </li>
          )),
        )}
      </ul>
    </section>
  )
}

export function WritingNudge({ hasEntryToday }: { hasEntryToday: boolean }) {
  const c = useController()
  const now = useNow()
  const [dismissedOn, setDismissed] = useState(getNudgeDismissedOn)
  const day = localDate(now)
  if (
    c.readOnly ||
    !shouldNudge({ now, nudgeTime: getNudgeTime(), hasEntryToday, dismissedOn, today: day })
  ) {
    return null
  }
  return (
    <Banner
      tone="gentle"
      icon="today"
      className="banner-gentle"
      onDismiss={() => {
        setNudgeDismissedOn(day)
        setDismissed(day)
      }}
      dismissLabel="Not today"
      actions={
        <a className="primary small button-like" href={href({ name: 'new', date: null })}>
          Write now
        </a>
      }
    >
      No entry yet today. A few lines are enough.
    </Banner>
  )
}

export function BackupProgress({ progress }: { progress: { done: number; total: number } }) {
  return (
    <div>
      <Spinner label={`Downloading ${progress.done} of ${progress.total} files…`} />
      <ProgressBar value={progress.done} max={progress.total} />
    </div>
  )
}

/** Hidden for the rest of this visit after "Later". */
let backupLater = false

/** "Back up now" banner when the last encrypted backup is more than 30 days old. */
export function BackupReminder() {
  const c = useController()
  const now = useNow()
  const last = useLastBackup()
  const [later, setLater] = useState(backupLater)
  const { progress, error, setError, run } = useBackup()
  // Until the first sync of this visit, settings.vds (with the date of a backup made on another
  // device) may not have arrived yet; don't nag on stale information.
  const settled = c.settingsSettled
  if (
    !progress &&
    !error &&
    (later ||
      !settled ||
      !backupOverdue({ lastBackupAt: last, vaultCreatedAt: c.vault?.createdAt ?? null, now }))
  ) {
    return null
  }
  return (
    <Banner
      icon="download"
      className="banner-backup"
      onDismiss={
        progress
          ? undefined
          : () => {
              backupLater = true
              setLater(true)
            }
      }
      dismissLabel="Later"
      actions={
        progress ? undefined : (
          <button className="primary small" onClick={() => void run()} disabled={!c.online}>
            Back up now
          </button>
        )
      }
    >
      {progress ? (
        <BackupProgress progress={progress} />
      ) : (
        <>
          {last
            ? `Your last encrypted backup was ${daysSince(last, now)} days ago.`
            : "You haven't made an encrypted backup yet."}{' '}
          Keep a copy outside Google Drive.
        </>
      )}
      <ErrorNote message={error} onClose={() => setError(null)} />
    </Banner>
  )
}
