import { useSyncExternalStore } from 'react'

/** Pages of Settings; without one, the overview (Google Drive, the list of pages, Remove). */
export const SETTINGS_PAGES = [
  'security',
  'writing',
  'appearance',
  'storage',
  'copies',
  'about',
] as const
export type SettingsPage = (typeof SETTINGS_PAGES)[number]

export type Route =
  | { name: 'day'; date: string | null }
  | { name: 'entry'; id: string; edit: boolean }
  | { name: 'new'; date: string | null; template?: string | null; prompt?: number | null }
  | { name: 'templates'; edit: string | null }
  | { name: 'timeline'; tag: string | null; place?: string | null }
  /** Places entries were written at, with counts (Timeline → Places). */
  | { name: 'places' }
  /** The Insights tab: a month calendar, then the year's insights. A chosen day shows its
   *  entries (its own page on narrow screens, the right pane on desktop, where `entry` can also
   *  be open). Old #/calendar and #/insights/<year> links still land here. */
  | { name: 'insights'; month: string | null; day?: string | null; entry?: string | null }
  | { name: 'settings'; page?: SettingsPage | null }
  /** Diagnostics: does streaming playback work in this browser? Works locked or unlocked. */
  | { name: 'streamtest' }

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, '').split('/').filter(Boolean)
  const [head, a, b] = parts
  const date = (v?: string) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null)
  switch (head) {
    case 'day':
      return { name: 'day', date: date(a) }
    case 'entry':
      return a && /^[0-9a-f]{32}$/.test(a)
        ? { name: 'entry', id: a, edit: b === 'edit' }
        : { name: 'day', date: null }
    case 'new': {
      const [, , kind, value] = parts
      return {
        name: 'new',
        date: date(a),
        template: kind === 't' && value && /^[0-9a-f]{32}$/.test(value) ? value : null,
        prompt: kind === 'p' && value && /^-?\d{1,4}$/.test(value) ? Number(value) : null,
      }
    }
    case 'templates':
      return { name: 'templates', edit: a === 'new' || (a && /^[0-9a-f]{32}$/.test(a)) ? a : null }
    case 'timeline': {
      let value: string | null = null
      if ((a === 'tag' || a === 'place') && b) {
        try {
          value = decodeURIComponent(b)
        } catch {
          value = null
        }
      }
      return a === 'place'
        ? { name: 'timeline', tag: null, place: value }
        : { name: 'timeline', tag: a === 'tag' ? value : null }
    }
    case 'places':
      return { name: 'places' }
    case 'insights':
    case 'calendar': {
      const day = date(a)
      if (day) {
        const entry = b && /^[0-9a-f]{32}$/.test(b) ? b : null
        return { name: 'insights', month: day.slice(0, 7), day, entry }
      }
      if (a && /^\d{4}-\d{2}$/.test(a)) return { name: 'insights', month: a, day: null }
      // an old year link (#/insights/2025): that year's last month, or this month this year
      if (a && /^\d{4}$/.test(a)) {
        const now = new Date()
        const month = Number(a) === now.getFullYear() ? null : `${a}-12`
        return { name: 'insights', month, day: null }
      }
      return { name: 'insights', month: null, day: null }
    }
    case 'settings':
      return { name: 'settings', page: SETTINGS_PAGES.find((p) => p === a) ?? null }
    case 'stream-test':
      return { name: 'streamtest' }
    default:
      return { name: 'day', date: null }
  }
}

export function href(route: Route): string {
  switch (route.name) {
    case 'day':
      return route.date ? `#/day/${route.date}` : '#/'
    case 'entry':
      return `#/entry/${route.id}${route.edit ? '/edit' : ''}`
    case 'new': {
      const base = `#/new/${route.date ?? 'today'}`
      if (route.template) return `${base}/t/${route.template}`
      if (route.prompt !== null && route.prompt !== undefined) return `${base}/p/${route.prompt}`
      return route.date ? base : '#/new'
    }
    case 'templates':
      return route.edit ? `#/templates/${route.edit}` : '#/templates'
    case 'timeline':
      if (route.place) return `#/timeline/place/${encodeURIComponent(route.place)}`
      return route.tag ? `#/timeline/tag/${encodeURIComponent(route.tag)}` : '#/timeline'
    case 'places':
      return '#/places'
    case 'insights':
      if (route.day) return `#/insights/${route.day}${route.entry ? `/${route.entry}` : ''}`
      return route.month ? `#/insights/${route.month}` : '#/insights'
    case 'settings':
      return route.page ? `#/settings/${route.page}` : '#/settings'
    case 'streamtest':
      return '#/stream-test'
  }
}

export function navigate(route: Route, replace = false): void {
  const target = href(route)
  if (replace) {
    history.replaceState(null, '', target)
    window.dispatchEvent(new HashChangeEvent('hashchange'))
  } else {
    location.hash = target
  }
}

function subscribe(cb: () => void) {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export function useRoute(): Route {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return parseRoute(hash)
}

// In-app history depth, so a "back" button can use history.back() when it stays in the app.
let depth = 0
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => depth++)

/** Goes back within the app, or to `fallback` when the page was opened directly. */
export function goBack(fallback: Route): void {
  if (depth > 0 && history.length > 1) history.back()
  else navigate(fallback, true)
}

/** The Timeline filter last shown, so the desktop list beside an open entry keeps it. */
let lastList: { tag: string | null; place: string | null } = { tag: null, place: null }
function trackList() {
  const r = parseRoute(location.hash)
  if (r.name === 'timeline') lastList = { tag: r.tag, place: r.place ?? null }
}
if (typeof window !== 'undefined') {
  trackList()
  window.addEventListener('hashchange', trackList)
}
export function lastTimelineFilter(): { tag: string | null; place: string | null } {
  return lastList
}
