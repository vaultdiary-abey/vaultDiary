// Toasts: short confirmations ("Entry deleted"), at most with one optional action (Undo).
// Never for things that need action.

type ToastAction = { label: string; run: () => void }
type ToastItem = { id: number; text: string; action?: ToastAction }
let toasts: ToastItem[] = []
let toastSeq = 0
const toastListeners = new Set<() => void>()
const emitToasts = () => toastListeners.forEach((l) => l())

export function dismissToast(id: number): void {
  toasts = toasts.filter((t) => t.id !== id)
  emitToasts()
}

export function toast(text: string, opts: { ms?: number; action?: ToastAction } = {}): void {
  const id = ++toastSeq
  toasts = [...toasts.slice(-2), { id, text, action: opts.action }]
  emitToasts()
  setTimeout(() => dismissToast(id), opts.ms ?? 2600)
}

export function subscribeToasts(cb: () => void): () => void {
  toastListeners.add(cb)
  return () => toastListeners.delete(cb)
}

export function currentToasts(): readonly ToastItem[] {
  return toasts
}
