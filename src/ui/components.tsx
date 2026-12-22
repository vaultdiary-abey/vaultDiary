import {
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import { useController } from './controllerContext'
import { Icon, type IconName } from './icons'
import { currentToasts, dismissToast, subscribeToasts } from './toast'
import { TopBarSlot } from './topBarSlot'

export function Spinner({ label }: { label?: string }) {
  return (
    <div className="spinner-row" role="status">
      <span className="spinner" aria-hidden="true" />
      {label && <span>{label}</span>}
    </div>
  )
}

export function ErrorNote({
  message,
  onClose,
  id,
}: {
  message: string | null
  onClose?: () => void
  id?: string
}) {
  if (!message) return null
  return (
    <div className="note note-error" role="alert" id={id}>
      <span>{message}</span>
      {onClose && (
        <IconButton icon="close" label="Dismiss" onClick={onClose} variant="quiet" tip={false} />
      )}
    </div>
  )
}

export function Card({
  children,
  className = '',
  id,
}: {
  children: ReactNode
  className?: string
  id?: string
}) {
  return (
    <section className={`card ${className}`} id={id}>
      {children}
    </section>
  )
}

export function PassphraseInput(props: {
  id: string
  label: string
  value: string
  onChange: (v: string) => void
  autoComplete: 'current-password' | 'new-password'
  autoFocus?: boolean
  /** While the key is being worked out: the field is read-only. */
  busy?: boolean
  /** Id of a hint or error that describes the field. */
  describedBy?: string
  invalid?: boolean
}) {
  const [show, setShow] = useState(false)
  return (
    <div className="field">
      <label htmlFor={props.id}>{props.label}</label>
      <div className="input-row passphrase-row">
        <input
          id={props.id}
          type={show ? 'text' : 'password'}
          value={props.value}
          onChange={(e) => props.onChange(e.target.value)}
          autoComplete={props.autoComplete}
          autoFocus={props.autoFocus}
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          readOnly={props.busy}
          aria-describedby={props.describedBy}
          aria-invalid={props.invalid || undefined}
        />
        <button
          type="button"
          className="ghost small show-toggle"
          onClick={() => setShow((s) => !s)}
        >
          {show ? 'Hide' : 'Show'}
        </button>
      </div>
    </div>
  )
}

/**
 * Goes first in every form that asks for the diary's passphrase. Password managers save and find
 * a passphrase by its user name, and can hold two for this site: the passphrase ("Vault Diary",
 * the name the iPhone app uses) and the recovery words. Naming the one that is wanted makes them
 * offer the passphrase, and gives them a user name field so no other text box gets filled.
 */
export function PassphraseUser() {
  return (
    <input
      className="sr-only"
      type="text"
      name="username"
      autoComplete="username"
      value="Vault Diary"
      readOnly
      tabIndex={-1}
      aria-hidden="true"
    />
  )
}

/** The primary button with its own quiet working state, so nothing around it moves. */
export function WorkingButton(props: {
  busy: boolean
  disabled: boolean
  label: string
  busyLabel: string
}) {
  return (
    <>
      <button
        className="primary big gate-primary"
        type="submit"
        disabled={props.disabled || props.busy}
        aria-busy={props.busy}
      >
        {props.busy ? (
          <>
            <span className="spinner spinner-on-accent" aria-hidden="true" />
            {props.busyLabel}
          </>
        ) : (
          props.label
        )}
      </button>
      <p className="sr-only" role="status">
        {props.busy ? props.busyLabel : ''}
      </p>
    </>
  )
}

export function ProgressBar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0
  return (
    <div
      className="progress"
      role="progressbar"
      aria-valuenow={pct}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className="progress-fill" style={{ width: `${pct}%` }} />
    </div>
  )
}

/** "Update available — reload", shown when a new version of the app has been deployed. */
export function UpdateBanner({ top = false }: { top?: boolean }) {
  const c = useController()
  const [busy, setBusy] = useState(false)
  const [later, setLater] = useState(false)
  if (!c.updateAvailable || later) return null
  return (
    <Banner
      icon="sparkle"
      className={top ? 'banner-top' : ''}
      onDismiss={() => setLater(true)}
      dismissLabel="Later"
      actions={
        <button
          className="primary small"
          disabled={busy}
          onClick={() => {
            setBusy(true)
            void c.applyUpdate().finally(() => setBusy(false))
          }}
        >
          {busy ? 'Reloading…' : 'Reload'}
        </button>
      }
    >
      A new version of Vault Diary is available.
    </Banner>
  )
}

/**
 * A compact strip for something the user should act on: icon, one or two lines, actions and
 * a close button. Status that needs no action belongs in the top bar, not here.
 */
export function Banner({
  icon,
  tone = 'info',
  children,
  actions,
  onDismiss,
  dismissLabel = 'Dismiss',
  className = '',
  role = 'status',
}: {
  icon?: IconName
  tone?: 'info' | 'gentle' | 'error'
  children: ReactNode
  actions?: ReactNode
  onDismiss?: () => void
  dismissLabel?: string
  className?: string
  role?: 'status' | 'alert'
}) {
  return (
    <div className={`banner banner-${tone} ${className}`.trim()} role={role}>
      {icon && (
        <span className="banner-icon">
          <Icon name={icon} size={18} />
        </span>
      )}
      <div className="banner-text">{children}</div>
      {actions && <div className="banner-actions">{actions}</div>}
      {onDismiss && (
        <IconButton icon="close" label={dismissLabel} onClick={onDismiss} variant="quiet" />
      )}
    </div>
  )
}

// ================================================================ design-system components
// See docs/DESIGN_SYSTEM.md. Styling lives in styles.css under "components".

/** A square icon-only control (button or link) with an accessible label and a tooltip. */
export function IconButton({
  icon,
  label,
  onClick,
  href,
  variant = 'ghost',
  pressed,
  expanded,
  disabled,
  tip = true,
  className = '',
  shortcut,
  tipEnd = false,
  ...rest
}: {
  icon: IconName
  label: string
  onClick?: (e: MouseEvent<HTMLElement>) => void
  href?: string
  variant?: 'ghost' | 'primary' | 'quiet'
  pressed?: boolean
  expanded?: boolean
  disabled?: boolean
  /** Show the label as a tooltip on hover/focus (desktop). */
  tip?: boolean
  className?: string
  /** Keyboard shortcut shown in the tooltip. */
  shortcut?: string
  /** Align the tooltip to the right edge (buttons at the end of a bar). */
  tipEnd?: boolean
  autoFocus?: boolean
  'aria-controls'?: string
  'aria-haspopup'?: 'dialog' | 'menu' | 'true'
}) {
  const cls = `icon-btn icon-btn-${variant} ${className}`.trim()
  const tipText = tip ? (shortcut ? `${label} (${shortcut})` : label) : undefined
  const tipAlign = tipText && tipEnd ? { 'data-tip-end': '' } : {}
  if (href) {
    return (
      <a className={cls} href={href} aria-label={label} data-tip={tipText} {...tipAlign} {...rest}>
        <Icon name={icon} />
      </a>
    )
  }
  return (
    <button
      type="button"
      className={cls}
      onClick={onClick}
      aria-label={label}
      aria-pressed={pressed}
      aria-expanded={expanded}
      disabled={disabled}
      data-tip={tipText}
      {...tipAlign}
      {...rest}
    >
      <Icon name={icon} />
    </button>
  )
}

/** A small rounded pill: metadata, filters, tags. Button when clickable, link with href. */
export function Chip({
  icon,
  children,
  onClick,
  href,
  selected,
  empty,
  label,
  className = '',
  expanded,
  testId,
}: {
  icon?: IconName
  children: ReactNode
  onClick?: () => void
  href?: string
  selected?: boolean
  /** Dashed "add …" look for unset metadata. */
  empty?: boolean
  /** Accessible name when the visible text isn't enough. */
  label?: string
  className?: string
  expanded?: boolean
  testId?: string
}) {
  const cls = `chip${selected ? ' selected' : ''}${empty ? ' chip-empty' : ''} ${className}`.trim()
  const inner = (
    <>
      {icon && <Icon name={icon} size={15} />}
      <span className="chip-text">{children}</span>
    </>
  )
  if (href)
    return (
      <a className={cls} href={href} aria-label={label} data-testid={testId}>
        {inner}
      </a>
    )
  if (onClick)
    return (
      <button
        type="button"
        className={cls}
        onClick={onClick}
        aria-label={label}
        aria-expanded={expanded}
        aria-pressed={expanded === undefined ? selected : undefined}
        data-testid={testId}
      >
        {inner}
      </button>
    )
  return (
    <span className={cls} aria-label={label} data-testid={testId}>
      {inner}
    </span>
  )
}

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])'

/**
 * A small panel anchored under its trigger on wide screens, a bottom sheet on phones.
 * Esc and a click outside close it; focus moves in on open and back to the trigger on close.
 * Put it inside a `.pop-anchor` together with its trigger.
 */
export function Popover({
  label,
  onClose,
  children,
  align = 'start',
  className = '',
}: {
  label: string
  onClose: () => void
  children: ReactNode
  align?: 'start' | 'end'
  className?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  useEffect(() => {
    closeRef.current = onClose
  })
  useEffect(() => {
    const el = ref.current
    const trigger = document.activeElement as HTMLElement | null
    const first = el?.querySelector<HTMLElement>('[autofocus], ' + FOCUSABLE)
    ;(first ?? el)?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        closeRef.current()
      }
    }
    const onDown = (e: PointerEvent) => {
      const anchor = el?.closest('.pop-anchor')
      if (anchor && !anchor.contains(e.target as Node)) closeRef.current()
    }
    window.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onDown)
      if (trigger && document.contains(trigger)) trigger.focus({ preventScroll: true })
    }
  }, [])
  return (
    <>
      <div className="pop-scrim" aria-hidden="true" onClick={onClose} />
      <div
        ref={ref}
        className={`popover popover-${align} ${className}`.trim()}
        role="dialog"
        aria-label={label}
        tabIndex={-1}
      >
        <div className="popover-head">
          <span className="popover-title">{label}</span>
          <IconButton icon="close" label="Close" onClick={onClose} tip={false} />
        </div>
        {children}
      </div>
    </>
  )
}

/** Two to four mutually exclusive choices. Links (navigation) or buttons (state). */
export function Segmented<T extends string>({
  label,
  options,
  value,
  onChange,
}: {
  label: string
  options: { value: T; label: string; href?: string }[]
  value: T
  onChange?: (v: T) => void
}) {
  return (
    <div className="segmented" role="group" aria-label={label}>
      {options.map((o) =>
        o.href ? (
          <a
            key={o.value}
            href={o.href}
            className={o.value === value ? 'on' : ''}
            aria-current={o.value === value ? 'page' : undefined}
          >
            {o.label}
          </a>
        ) : (
          <button
            key={o.value}
            type="button"
            className={o.value === value ? 'on' : ''}
            aria-pressed={o.value === value}
            onClick={() => onChange?.(o.value)}
          >
            {o.label}
          </button>
        ),
      )}
    </div>
  )
}

/** Calm placeholder for "nothing here": an icon, one line, optional detail and action. */
export function EmptyState({
  icon,
  title,
  children,
  action,
  className = '',
}: {
  icon: IconName
  title: string
  children?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={`empty-state ${className}`.trim()}>
      <span className="empty-icon">
        <Icon name={icon} size={22} />
      </span>
      <p className="empty-title">{title}</p>
      {children && <p className="empty-text">{children}</p>}
      {action}
    </div>
  )
}

// ---- toasts: short confirmations ("Entry deleted"); the store is in toast.ts.

export function Toasts() {
  const list = useSyncExternalStore(subscribeToasts, currentToasts)
  return (
    <div className="toasts" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast${t.action ? ' has-action' : ''}`}>
          {t.text}
          {t.action && (
            <button
              type="button"
              className="toast-action"
              onClick={() => {
                dismissToast(t.id)
                t.action?.run()
              }}
            >
              {t.action.label}
            </button>
          )}
        </div>
      ))}
    </div>
  )
}

// ---- page bar: each screen puts its title and actions into the shell's top bar.

/** The current screen's part of the top bar (title, back, actions). Rendered by the Shell. */
export function PageBar({
  title,
  sub,
  leading,
  actions,
  heading = true,
  inline = false,
}: {
  title?: ReactNode
  sub?: ReactNode
  leading?: ReactNode
  actions?: ReactNode
  /** The title is the screen's h1 (default); false when the content has its own h1. */
  heading?: boolean
  /** Render in place (a pane's own bar) instead of in the shell's top bar. */
  inline?: boolean
}) {
  const slot = useContext(TopBarSlot)
  const content = (
    <>
      {leading}
      <div className="bar-title">
        {title && (heading ? <h1>{title}</h1> : <p className="bar-heading">{title}</p>)}
        {sub && <p className="bar-sub">{sub}</p>}
      </div>
      {actions && <div className="bar-actions">{actions}</div>}
    </>
  )
  if (inline) return <div className="pane-bar">{content}</div>
  if (!slot) return null
  return createPortal(content, slot)
}
