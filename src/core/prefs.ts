// Per-device, non-secret preferences (localStorage, guarded: it can be unavailable).

export type Theme = 'system' | 'light' | 'dark'

function read(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function write(key: string, value: string): void {
  try {
    localStorage.setItem(key, value)
  } catch {
    // ignore
  }
}

function remove(key: string): void {
  try {
    localStorage.removeItem(key)
  } catch {
    // ignore
  }
}

export const AUTO_LOCK_CHOICES = [1, 5, 10, 15, 30, 60] as const

export function getAutoLockMinutes(): number {
  const n = Number(read('vd.autoLockMinutes'))
  return AUTO_LOCK_CHOICES.includes(n as (typeof AUTO_LOCK_CHOICES)[number]) ? n : 10
}

export function setAutoLockMinutes(minutes: number): void {
  write('vd.autoLockMinutes', String(minutes))
}

export function getTheme(): Theme {
  const t = read('vd.theme')
  return t === 'light' || t === 'dark' ? t : 'system'
}

export function setTheme(theme: Theme): void {
  write('vd.theme', theme)
  applyTheme(theme)
}

export function applyTheme(theme: Theme = getTheme()): void {
  const root = document.documentElement
  if (theme === 'system') delete root.dataset.theme
  else root.dataset.theme = theme
  const accent = getAccent()
  if (accent === 'ink') delete root.dataset.accent
  else root.dataset.accent = accent
  if (getDots()) delete root.dataset.dots
  else root.dataset.dots = 'off'
}

/** Accent colour of the minimal theme. */
export const ACCENTS = [
  { id: 'ink', label: 'Ink' },
  { id: 'sage', label: 'Sage' },
  { id: 'clay', label: 'Clay' },
  { id: 'graphite', label: 'Graphite' },
] as const
export type Accent = (typeof ACCENTS)[number]['id']

export function getAccent(): Accent {
  const a = read('vd.accent')
  return ACCENTS.some((x) => x.id === a) ? (a as Accent) : 'ink'
}

export function setAccent(accent: Accent): void {
  write('vd.accent', accent)
  applyTheme()
}

/** The dotted "paper" background (on unless turned off). */
export function getDots(): boolean {
  return read('vd.dots') !== 'off'
}

export function setDots(on: boolean): void {
  write('vd.dots', on ? 'on' : 'off')
  applyTheme()
}

/** Longest voice note. Videos have no limit. */
export const AUDIO_MAX_MINUTES = 60

/** Forgets choices that no longer exist (the longest-video setting). */
export function dropOldPrefs(): void {
  remove('vd.maxVideoMinutes')
}

/** When "Later" was last tapped on "Save your recovery words" (ISO time), or null. */
export function getRecoveryWordsLaterAt(): string | null {
  return read('vd.recoveryWordsLaterAt')
}

export function setRecoveryWordsLaterAt(at: string): void {
  write('vd.recoveryWordsLaterAt', at)
}

/** The one stronger reminder to save recovery words (at 10 entries) has been shown. */
export function getRecoveryReminderShown(): boolean {
  return read('vd.recoveryReminderShown') === 'yes'
}

export function setRecoveryReminderShown(): void {
  write('vd.recoveryReminderShown', 'yes')
}

/** Recovery words made here lost to ones another device had set up; kept until seen. */
export function getRecoveryWordsLost(): boolean {
  return read('vd.recoveryWordsLost') === 'yes'
}

export function setRecoveryWordsLost(lost: boolean): void {
  if (lost) write('vd.recoveryWordsLost', 'yes')
  else remove('vd.recoveryWordsLost')
}

/** The diary was removed from this device: its reminders start afresh. */
export function clearRecoveryPrefs(): void {
  remove('vd.recoveryWordsLaterAt')
  remove('vd.recoveryReminderShown')
  remove('vd.recoveryWordsLost')
}

/** "Don't show this again" on the note that a shared entry is not encrypted. */
export function getShareWarned(): boolean {
  return read('vd.shareWarned') === 'yes'
}

export function setShareWarned(): void {
  write('vd.shareWarned', 'yes')
}

/** Evening writing nudge: "HH:MM" (24 h) after which the Today view nudges, or "off". */
export const DEFAULT_NUDGE_TIME = '20:00'

export function getNudgeTime(): string {
  const v = read('vd.nudgeTime')
  return v === 'off' || (v && /^([01]\d|2[0-3]):[0-5]\d$/.test(v)) ? v : DEFAULT_NUDGE_TIME
}

export function setNudgeTime(value: string): void {
  write('vd.nudgeTime', value)
}

/** The day (yyyy-MM-dd) the nudge was last dismissed, so "Not today" lasts until tomorrow. */
export function getNudgeDismissedOn(): string | null {
  return read('vd.nudgeDismissedOn')
}

export function setNudgeDismissedOn(day: string): void {
  write('vd.nudgeDismissedOn', day)
}

/**
 * Location on this device: 'unknown' until the app has asked once; 'asked' after you agreed to
 * the explanation; 'off' after the browser refused (permission denied) or timed out, so the app
 * doesn't ask again until you choose "Try again" in Settings.
 */
export type LocationState = 'unknown' | 'asked' | 'off'
export type LocationOffReason = 'denied' | 'timeout' | 'unavailable' | 'declined'

export function getLocationState(): LocationState {
  const v = read('vd.locationState')
  return v === 'asked' || v === 'off' ? v : 'unknown'
}

export function getLocationOffReason(): LocationOffReason | null {
  const v = read('vd.locationOffReason')
  return v === 'denied' || v === 'timeout' || v === 'unavailable' || v === 'declined' ? v : null
}

export function setLocationState(state: LocationState, reason: LocationOffReason | null = null) {
  write('vd.locationState', state)
  write('vd.locationOffReason', reason ?? '')
}

/** The growing plant beside the Timeline (on unless turned off). */
export function getTimelinePlant(): boolean {
  return read('vd.timelinePlant') !== 'off'
}

export function setTimelinePlant(on: boolean): void {
  write('vd.timelinePlant', on ? 'on' : 'off')
}
