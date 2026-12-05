import { useSyncExternalStore } from 'react'

/** Layout breakpoints, mirrored in styles.css (--bp-*). */
export const PHONE_MAX = 699
export const WIDE_MIN = 1101

function query(q: string): MediaQueryList | null {
  try {
    return matchMedia(q)
  } catch {
    return null
  }
}

/** Live result of a media query. Read synchronously on first render, so no layout jump. */
export function useMedia(q: string): boolean {
  return useSyncExternalStore(
    (cb) => {
      const m = query(q)
      m?.addEventListener('change', cb)
      return () => m?.removeEventListener('change', cb)
    },
    () => query(q)?.matches ?? false,
    () => false,
  )
}

/** Desktop: sidebar with labels and the two-pane Timeline. */
export const useWide = () => useMedia(`(min-width: ${WIDE_MIN}px)`)
/** Phone: bottom tab bar. */
export const usePhone = () => useMedia(`(max-width: ${PHONE_MAX}px)`)
