// Which entry's menu is open (right-click or long press on a row), and the row's handlers.
import { useEffect, useRef, useSyncExternalStore } from 'react'
import type { MouseEvent, PointerEvent } from 'react'

export interface EntryMenuTarget {
  id: string
  /** Where the row leads (Open). */
  to: string
  x: number
  y: number
  /** The row, to give the focus back to. */
  row: HTMLElement
}

let target: EntryMenuTarget | null = null
const listeners = new Set<() => void>()

export function setEntryMenu(next: EntryMenuTarget | null): void {
  target = next
  listeners.forEach((l) => l())
}

export function useEntryMenuTarget(): EntryMenuTarget | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => target,
  )
}

const LONG_PRESS_MS = 500
/** A finger that moves this far is scrolling. */
const MOVE_LIMIT = 10

/**
 * Handlers for an entry row: right-click, the keyboard's menu key, and a long press. Android
 * sends `contextmenu` for a long press itself; iPhones and iPads don't, hence the timer.
 * Shift + right-click still gives the browser's own menu.
 */
export function useEntryMenuTrigger(id: string, to: string, enabled: boolean) {
  const press = useRef<{ x: number; y: number; timer: ReturnType<typeof setTimeout> } | null>(null)
  const opened = useRef(false)
  const cancel = () => {
    if (press.current) clearTimeout(press.current.timer)
    press.current = null
  }
  useEffect(() => cancel, [])
  if (!enabled) return {}
  const open = (row: HTMLElement, x: number, y: number) => {
    cancel()
    setEntryMenu({ id, to, x, y, row })
  }
  return {
    onContextMenu: (e: MouseEvent<HTMLElement>) => {
      if (e.shiftKey) return
      e.preventDefault()
      // The menu key has no pointer position: open at the row instead.
      const box = e.currentTarget.getBoundingClientRect()
      const at = e.clientX || e.clientY
      if (!opened.current) {
        open(e.currentTarget, at ? e.clientX : box.left + 24, at ? e.clientY : box.top + 24)
      }
    },
    onPointerDown: (e: PointerEvent<HTMLElement>) => {
      opened.current = false
      cancel()
      if (e.pointerType !== 'touch' || !e.isPrimary) return
      const row = e.currentTarget
      const { clientX: x, clientY: y } = e
      press.current = {
        x,
        y,
        timer: setTimeout(() => {
          opened.current = true
          open(row, x, y)
        }, LONG_PRESS_MS),
      }
    },
    onPointerMove: (e: PointerEvent<HTMLElement>) => {
      const p = press.current
      if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > MOVE_LIMIT) cancel()
    },
    onPointerUp: cancel,
    onPointerCancel: cancel,
    // Lifting the finger after a long press must not open the entry as well.
    onClick: (e: MouseEvent<HTMLElement>) => {
      if (!opened.current) return
      opened.current = false
      e.preventDefault()
    },
  }
}
