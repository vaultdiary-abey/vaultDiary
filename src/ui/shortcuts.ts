// Keyboard shortcuts (desktop). The Shell owns the single keydown listener; screens talk to it
// through the small pieces of state and the events below.

export const SHORTCUTS: { keys: string[]; label: string }[] = [
  { keys: ['N'], label: 'New entry' },
  { keys: ['/'], label: 'Search' },
  { keys: ['J'], label: 'Next entry in the list' },
  { keys: ['K'], label: 'Previous entry in the list' },
  { keys: ['Esc'], label: 'Close (editor, entry, sheet)' },
  { keys: ['Mod', 'Enter'], label: 'Save and close the editor' },
  { keys: ['Mod', 'L'], label: 'Lock now' },
  { keys: ['?'], label: 'Show these shortcuts' },
]

export const isMac = () => /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
export const modKey = () => (isMac() ? '⌘' : 'Ctrl')

/** Entry ids in the order the Timeline currently shows them, for J/K. */
let listOrder: readonly string[] = []
export function setListOrder(ids: readonly string[]): void {
  listOrder = ids
}
export function getListOrder(): readonly string[] {
  return listOrder
}

/** Set by "/" so the Timeline focuses its search field when it mounts or is already shown. */
let wantSearch = false
export function requestSearchFocus(): void {
  wantSearch = true
  window.dispatchEvent(new Event('vd:search'))
}
export function takeSearchRequest(): boolean {
  const w = wantSearch
  wantSearch = false
  return w
}

/** Fired on ⌘/Ctrl+Enter and Esc in the editor: save and close. */
export const SAVE_EVENT = 'vd:save-close'

export function isTyping(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null
  if (!el || !el.tagName) return false
  if (el.isContentEditable) return true
  if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true
  if (el.tagName === 'INPUT') {
    const t = (el as HTMLInputElement).type
    return !['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color'].includes(t)
  }
  return false
}

/** A modal layer (sheet, popover, viewer, dialog) is open: it handles its own keys. */
export function modalOpen(): boolean {
  return !!document.querySelector('[aria-modal="true"], .popover, .viewer, .entry-menu')
}
