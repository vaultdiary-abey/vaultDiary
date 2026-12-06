// The look of the screens before the diary is open (sign in, create vault, unlock): one calm
// centred card with the logo; on desktop a narrow side panel with a pothos vine.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { Icon } from './icons'

/** The Vault Diary mark: a rounded vault with a pothos leaf inside. Inline SVG, decorative. */
export function Logo({ size = 40, className = '' }: { size?: number; className?: string }) {
  return (
    <svg
      className={`logo-mark ${className}`.trim()}
      width={size}
      height={size}
      viewBox="0 0 40 40"
      aria-hidden="true"
      focusable="false"
    >
      <rect className="logo-vault" x="2" y="2" width="36" height="36" rx="11" />
      <circle className="logo-dial" cx="20" cy="20" r="12.5" />
      <g transform="translate(20 21) rotate(-35) scale(0.82)">
        <path
          className="logo-leaf"
          d="M-9 0C-9-5.5-4.5-8.4 0-6.2 4.5-8.4 9-5.5 9 0 9 5 5 8.7 0 12-5 8.7-9 5-9 0Z"
        />
        <path className="logo-vein" d="M0-5.8V9.5" />
      </g>
      <path className="logo-stem" d="M17.1 16.8C16.2 14.4 16.8 12.2 18.6 10.6" />
    </svg>
  )
}

/** One pothos leaf: heart-shaped, petiole at the origin, tip along +x. */
const LEAF = 'M3 0C-1-6 3-15 14-15 24-15 33-6 37 0 33 6 24 15 14 15 3 15-1 6 3 0Z'

/** Leaves along the vine: position on the stem, angle, size, young (lighter, near the tip). */
const LEAVES: [number, number, number, number, boolean][] = [
  [92, 62, 22, 1.25, false],
  [90, 128, 158, 1.35, false],
  [92, 196, 26, 1.4, false],
  [86, 264, 154, 1.3, false],
  [98, 334, 20, 1.4, false],
  [91, 404, 160, 1.35, false],
  [86, 478, 24, 1.3, false],
  [90, 548, 156, 1.25, false],
  [103, 622, 22, 1.2, false],
  [95, 698, 158, 1.1, true],
  [82, 774, 26, 1, true],
  [90, 846, 160, 0.85, true],
]

/** The desktop side panel's vine: grows in once (not with reduced motion). */
function GateVine() {
  return (
    <svg
      className="gate-vine"
      viewBox="0 0 176 900"
      preserveAspectRatio="xMidYMin slice"
      aria-hidden="true"
      focusable="false"
    >
      <path
        className="gv-stem"
        pathLength={1}
        d="M98-6C72 52 112 96 92 150S70 236 94 300 108 380 88 438 70 520 92 580 110 660 90 720 72 800 92 860 96 896 94 906"
      />
      {LEAVES.map(([x, y, angle, s, young], i) => (
        <g key={i} transform={`translate(${x} ${y}) rotate(${angle}) scale(${Math.abs(s)})`}>
          <g className={`gv-leaf gv-leaf-${i + 1}`}>
            <path className="gv-petiole" d="M-4 0H3" />
            <path className={young ? 'gv-blade gv-young' : 'gv-blade'} d={LEAF} />
            <path className="gv-silver" d="M10-6C16-9 24-7 28-3 22-4 16-3 10-6Z" />
            <path className="gv-vein" d="M3 0C14 1 26 0 35 0" />
          </g>
        </g>
      ))}
    </svg>
  )
}

/**
 * When a gate screen gives way (most often: unlocked, the diary appears), a copy of it fades
 * out on top, so the change is one short crossfade with no blank frame. Nothing under reduced
 * motion. The copy never holds what was typed.
 */
function leaveGhost(page: HTMLElement) {
  if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
  const ghost = page.cloneNode(true) as HTMLElement
  for (const field of ghost.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>(
    'input, textarea',
  )) {
    field.removeAttribute('value')
    field.value = ''
  }
  // No duplicate ids or label links in the document while it fades.
  for (const el of ghost.querySelectorAll('[id], label[for]')) {
    el.removeAttribute('id')
    el.removeAttribute('for')
  }
  ghost.classList.add('gate-ghost')
  ghost.setAttribute('aria-hidden', 'true')
  ghost.inert = true
  const scrolled = window.scrollY
  // A microtask runs after React's commit and before the browser paints. If the page is still
  // in the document (React's development double-mount), nothing changed: no ghost.
  queueMicrotask(() => {
    if (page.isConnected) return
    document.body.append(ghost)
    ghost.scrollTop = scrolled
    const remove = () => ghost.remove()
    ghost.addEventListener('animationend', remove, { once: true })
    setTimeout(remove, 800)
  })
}

/** The vine grows in the first time a gate screen shows in this page, not on every lock. */
let vineGrown = false

/**
 * The frame of every screen before the diary is open. App keeps one mounted across them all
 * (sign in → find → set up → unlock), so only the card's content changes; when the diary opens,
 * the whole frame crossfades away.
 */
export function GateLayout({
  children,
  art = true,
  contentKey,
}: {
  children: ReactNode
  /** The vine side panel on desktop. */
  art?: boolean
  /** Changes when the card shows another screen: its content fades in. */
  contentKey?: string
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [still] = useState(() => vineGrown)
  useEffect(() => {
    vineGrown = true
  }, [])
  useLayoutEffect(() => {
    const page = ref.current
    // Locked again before the last crossfade ended: drop the old copy at once.
    for (const ghost of document.querySelectorAll('.gate-ghost')) ghost.remove()
    return () => {
      if (page) leaveGhost(page)
    }
  }, [])
  return (
    <div className="gate-page" ref={ref}>
      <div className={`gate-card${art ? ' has-art' : ''}`}>
        {art && (
          <div className={`gate-art${still ? ' still' : ''}`} aria-hidden="true">
            <GateVine />
          </div>
        )}
        <main className="gate">
          <div className="gate-brand">
            <Logo size={36} />
            <span className="gate-wordmark">Vault Diary</span>
          </div>
          <div className="gate-body" key={contentKey}>
            {children}
          </div>
        </main>
      </div>
    </div>
  )
}

/** "1 Passphrase → 2 Recovery words → 3 Confirm", with the current step marked. */
export function GateSteps({ current }: { current: 0 | 1 | 2 | 3 }) {
  const steps = ['Passphrase', 'Recovery words', 'Confirm']
  return (
    <ol className="gate-steps" aria-label="Steps to create your vault">
      {steps.map((label, i) => {
        const n = i + 1
        const state = n < current ? 'done' : n === current ? 'current' : 'todo'
        return (
          <li
            key={label}
            className={`gate-step ${state}`}
            aria-current={state === 'current' ? 'step' : undefined}
          >
            <span className="gate-step-num" aria-hidden="true">
              {state === 'done' ? <Icon name="check" size={14} /> : n}
            </span>
            <span className="gate-step-label">
              {label}
              {state === 'done' && <span className="sr-only"> (done)</span>}
            </span>
          </li>
        )
      })}
    </ol>
  )
}
