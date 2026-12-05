// Toasts: short confirmations ("Entry deleted"). Never for things that need action.

type ToastItem = { id: number; text: string }
let toasts: ToastItem[] = []
let toastSeq = 0
const toastListeners = new Set<() => void>()
const emitToasts = () => toastListeners.forEach((l) => l())

export function toast(text: string, ms = 2600): void {
  const id = ++toastSeq
  toasts = [...toasts.slice(-2), { id, text }]
  emitToasts()
  setTimeout(() => {
    toasts = toasts.filter((t) => t.id !== id)
    emitToasts()
  }, ms)
}

export function subscribeToasts(cb: () => void): () => void {
  toastListeners.add(cb)
  return () => toastListeners.delete(cb)
}

export function currentToasts(): readonly ToastItem[] {
  return toasts
}
