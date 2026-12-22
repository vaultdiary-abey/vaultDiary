import { useEffect, useRef, type ReactNode } from 'react'

/**
 * A sheet that must be dealt with before anything else: a native modal dialog, so focus stays
 * inside and the page behind can't be used. Centred on wide screens, at the bottom on phones.
 */
export function ModalSheet({
  label,
  onClose,
  children,
  className = '',
}: {
  label: string
  /** Escape. Leave out while closing by accident would lose something. */
  onClose?: () => void
  children: ReactNode
  className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current
    if (dialog && !dialog.open) dialog.showModal()
    return () => dialog?.close()
  }, [])
  return (
    <dialog
      ref={ref}
      className={`sheet modal-sheet ${className}`.trim()}
      aria-label={label}
      aria-modal="true"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        onClose?.()
      }}
      // The browser's own way to close (e.g. Android's back gesture) follows the same rule.
      onCancel={(e) => {
        if (e.target !== e.currentTarget) return
        e.preventDefault()
        onClose?.()
      }}
    >
      {children}
    </dialog>
  )
}
