// "Save your recovery words": the sheet that makes the 24 words (or replaces them), and the
// notices that remind the user while a diary has none. See FORMAT.md §3.2 for the rules.
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import {
  getRecoveryReminderShown,
  getRecoveryWordsLaterAt,
  setRecoveryReminderShown,
  setRecoveryWordsLaterAt,
} from '../core/prefs'
import { canTryPasskey } from '../core/webauthn'
import { normaliseWords } from '../crypto/bip39'
import { recoveryWordsSetUpAt } from '../crypto/vault'
import { showRecoveryNotice, showRecoveryReminder } from '../model/reminders'
import {
  Banner,
  Card,
  ErrorNote,
  IconButton,
  PassphraseInput,
  PassphraseUser,
  WorkingButton,
} from './components'
import { useController } from './controllerContext'
import { Icon } from './icons'
import { ModalSheet } from './ModalSheet'
import { printRecoverySheet } from './print'
import { RecoverySheet } from './screens/RecoverySheet'

/** The words step keeps the diary from locking while someone writes, but not forever. */
const WRITING_TIME = 10 * 60_000

type Step = 'intro' | 'words' | 'done' | 'check'

function pickThree(): number[] {
  const picks = new Set<number>()
  const buf = new Uint32Array(1)
  while (picks.size < 3) {
    crypto.getRandomValues(buf)
    picks.add(buf[0] % 24)
  }
  return [...picks].sort((a, b) => a - b)
}

function currentCt(vault: ReturnType<typeof useController>['vault']): string | null {
  const w = vault?.wrappers.find((x) => x.type === 'recovery') as { ct?: string } | undefined
  return w?.ct ?? null
}

function Heading({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLHeadingElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <h2 ref={ref} tabIndex={-1}>
      {children}
    </h2>
  )
}

export function RecoveryWordsSheet() {
  const c = useController()
  const [step, setStep] = useState<Step>('intro')
  const [elsewhere, setElsewhere] = useState(false)
  const close = () => c.closeRecoverySheet()
  return (
    <ModalSheet
      label="Recovery words"
      className="words-sheet"
      onClose={step === 'words' ? undefined : close}
    >
      {step === 'intro' && (
        <Intro
          elsewhere={elsewhere}
          onElsewhere={() => setElsewhere(true)}
          onReady={() => setStep('words')}
          onClose={close}
        />
      )}
      {step === 'words' && (
        <Words
          onSaved={() => setStep('done')}
          onElsewhere={() => {
            setElsewhere(true)
            setStep('intro')
          }}
          onCancel={close}
        />
      )}
      {step === 'done' && <Done onCheck={() => setStep('check')} onClose={close} />}
      {step === 'check' && <Check onBack={() => setStep('done')} onClose={close} />}
    </ModalSheet>
  )
}

function Intro(props: {
  elsewhere: boolean
  onElsewhere: () => void
  onReady: () => void
  onClose: () => void
}) {
  const c = useController()
  const [passphrase, setPassphrase] = useState('')
  const [busy, setBusy] = useState<'form' | 'passkey' | null>(null)
  const [error, setError] = useState<string | null>(null)
  // What this screen tells the user will stop working. If Google Drive turns out to hold other
  // words, nothing is made and the screen says so instead.
  const ct = currentCt(c.vault)
  const replacing = ct !== null
  const passkeys = canTryPasskey() ? c.passkeysHere() : []

  const make = async (secret: { passphrase: string } | { passkey: true }) => {
    if (busy) return
    setBusy('passkey' in secret ? 'passkey' : 'form')
    setError(null)
    try {
      const result = await c.prepareRecoveryWords(secret, ct)
      setPassphrase('')
      if (result === 'ready') props.onReady()
      else props.onElsewhere()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="stack">
      <div className="sheet-head">
        <Heading>{replacing ? 'Replace recovery words' : 'Save your recovery words'}</Heading>
        <IconButton icon="close" label="Close" onClick={props.onClose} tip={false} />
      </div>
      {props.elsewhere && replacing && (
        <p className="note note-warn" role="alert">
          Recovery words were already set up for this diary on another device. If you still have
          them, you don't need new ones.
        </p>
      )}
      <p>
        {replacing
          ? "You'll get 24 new words, and your old words will stop working."
          : 'If you ever forget your passphrase, 24 recovery words are the only way back into your diary.'}
      </p>
      <form
        className="stack"
        onSubmit={(e: FormEvent) => {
          e.preventDefault()
          void make({ passphrase })
        }}
      >
        <PassphraseUser />
        <PassphraseInput
          id="rw-pass"
          label="Your passphrase"
          value={passphrase}
          onChange={setPassphrase}
          autoComplete="current-password"
          busy={busy !== null}
          describedBy={error ? 'rw-error' : 'rw-why'}
          invalid={!!error}
        />
        <p className="hint" id="rw-why">
          So that only you can see the words.
        </p>
        <ErrorNote id="rw-error" message={error} onClose={() => setError(null)} />
        <WorkingButton
          busy={busy === 'form'}
          disabled={!passphrase || busy !== null}
          label={replacing ? 'Get new words' : 'Show my words'}
          busyLabel="Making your words…"
        />
      </form>
      {passkeys.length > 0 && (
        <button
          type="button"
          className="ghost big"
          disabled={busy !== null}
          aria-busy={busy === 'passkey'}
          onClick={() => void make({ passkey: true })}
        >
          <Icon name="key" size={18} />{' '}
          {busy === 'passkey' ? 'Waiting for your passkey…' : 'Use a passkey instead'}
        </button>
      )}
    </div>
  )
}

function WordList({ words }: { words: string[] }) {
  return (
    <ol className="word-grid" aria-label="Your 24 recovery words, in order">
      {words.map((w, i) => (
        <li key={i}>
          <span className="word-num">{i + 1}</span> {w}
        </li>
      ))}
    </ol>
  )
}

function Words(props: { onSaved: () => void; onElsewhere: () => void; onCancel: () => void }) {
  const c = useController()
  const [written, setWritten] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const words = c.newWords?.words ?? []

  useEffect(() => {
    const until = Date.now() + WRITING_TIME
    const t = setInterval(() => Date.now() < until && c.noteActivity(), 30_000)
    return () => clearInterval(t)
  }, [c])

  const save = async () => {
    setBusy(true)
    setError(null)
    try {
      if ((await c.saveRecoveryWords()) === 'saved') props.onSaved()
      else props.onElsewhere()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  return (
    <div className="stack">
      <Heading>Your recovery words</Heading>
      <p>
        Write them on paper, in order, and keep them somewhere safe. They are shown only once, and
        anyone who has them can open your diary.
      </p>
      <WordList words={words} />
      <button type="button" className="ghost" onClick={() => printRecoverySheet()}>
        Print them
      </button>
      <label className="check">
        <input type="checkbox" checked={written} onChange={(e) => setWritten(e.target.checked)} />
        I've written these down
      </label>
      <ErrorNote message={error} onClose={() => setError(null)} />
      <button
        type="button"
        className="primary big"
        disabled={!written || busy}
        aria-busy={busy}
        onClick={() => void save()}
      >
        Continue
      </button>
      <button type="button" className="link quiet-link" disabled={busy} onClick={props.onCancel}>
        Cancel, don't use these words
      </button>
      <RecoverySheet words={words} />
    </div>
  )
}

function Done(props: { onCheck: () => void; onClose: () => void }) {
  const c = useController()
  const words = c.newWords?.words ?? []
  // The sync that follows saving can find that another device was first.
  if (c.recoveryWordsLost) {
    return (
      <div className="stack">
        <Heading>Your new recovery words don't work</Heading>
        <p role="alert">{LOST_TEXT}</p>
        <button type="button" className="primary big" onClick={props.onClose}>
          Close
        </button>
      </div>
    )
  }
  return (
    <div className="stack">
      <Heading>Your recovery words are set up</Heading>
      <p>Your 24 words now open your diary if you forget your passphrase.</p>
      <div className="words-extra">
        <div>
          <strong>Check myself</strong>
          <p className="hint">Type three of your words to make sure you wrote them down right.</p>
        </div>
        <button type="button" className="ghost small" onClick={props.onCheck}>
          Check
        </button>
      </div>
      <div className="words-extra">
        <div>
          <strong>Print a recovery sheet</strong>
          <p className="hint">Printing is safest. Don't keep it in email or cloud storage.</p>
        </div>
        <button type="button" className="ghost small" onClick={() => printRecoverySheet()}>
          Print
        </button>
      </div>
      <button type="button" className="primary big" onClick={props.onClose}>
        Done
      </button>
      <RecoverySheet words={words} />
    </div>
  )
}

function Check(props: { onBack: () => void; onClose: () => void }) {
  const c = useController()
  const words = c.newWords?.words ?? []
  const [picks] = useState(pickThree)
  const [answers, setAnswers] = useState(['', '', ''])
  const [error, setError] = useState<string | null>(null)
  const [right, setRight] = useState(false)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const ok = picks.every((index, i) => normaliseWords(answers[i])[0] === words[index])
    setRight(ok)
    setError(ok ? null : "At least one word doesn't match. Check what you wrote down.")
  }

  if (right) {
    return (
      <div className="stack">
        <Heading>Your words are right</Heading>
        <p>Keep them somewhere safe.</p>
        <button type="button" className="primary big" onClick={props.onClose}>
          Done
        </button>
      </div>
    )
  }
  return (
    <form className="stack" onSubmit={submit} autoComplete="off">
      <Heading>Check your words</Heading>
      <p>Type these three words from your list.</p>
      <div className="word-checks">
        {picks.map((index, i) => (
          <div className="field" key={index}>
            <label htmlFor={`cw${i}`}>Word {index + 1}</label>
            <input
              id={`cw${i}`}
              value={answers[i]}
              onChange={(e) => setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
            />
          </div>
        ))}
      </div>
      <ErrorNote message={error} />
      <button className="primary big" type="submit" disabled={answers.some((a) => !a.trim())}>
        Check
      </button>
      <button type="button" className="link quiet-link" onClick={props.onBack}>
        Back
      </button>
    </form>
  )
}

// ---------------------------------------------------------------- notices

const LOST_TEXT =
  'Another device had already set up recovery words for this diary. Those still work. Throw away ' +
  'the ones you made on this device, or make new ones.'

/**
 * The recovery-words notice for Today and the Timeline: words made here that lost to another
 * device's come first, then "Save your recovery words". With neither, shows `children` (a less
 * important notice), so there is only one of them at a time.
 */
export function RecoveryNotice({ children = null }: { children?: ReactNode }) {
  const c = useController()
  const [laterAt, setLaterAt] = useState(getRecoveryWordsLaterAt)
  const [now, setNow] = useState(() => new Date())
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60_000)
    return () => clearInterval(t)
  }, [])
  if (c.readOnly) return children
  if (c.recoveryWordsLost) {
    return (
      <Banner
        icon="key"
        role="alert"
        actions={
          <>
            <button className="primary small" onClick={() => c.openRecoverySheet()}>
              Make new words
            </button>
            <button className="ghost small" onClick={() => c.dismissRecoveryWordsLost()}>
              OK
            </button>
          </>
        }
      >
        <strong>Your new recovery words don't work.</strong> {LOST_TEXT}
      </Banner>
    )
  }
  const entries = c.session?.list().length ?? 0
  // Until the first sync, words set up on another device may not be known here yet.
  if (
    !c.settingsSettled ||
    !showRecoveryNotice({ hasWords: c.hasRecoveryWords, entries, laterAt, now })
  ) {
    return children
  }
  return (
    <Banner
      icon="key"
      tone="gentle"
      actions={
        <>
          <button className="primary small" onClick={() => c.openRecoverySheet()}>
            Save now
          </button>
          <button
            className="ghost small"
            onClick={() => {
              const at = new Date()
              setRecoveryWordsLaterAt(at.toISOString())
              setNow(at)
              setLaterAt(at.toISOString())
            }}
          >
            Later
          </button>
        </>
      }
    >
      Save your recovery words so you never get locked out.
    </Banner>
  )
}

/** The one stronger reminder, when the diary reaches 10 entries and has no words. */
export function RecoveryReminder() {
  const c = useController()
  const [shown, setShown] = useState(getRecoveryReminderShown)
  const [open, setOpen] = useState(false)
  const due =
    !c.readOnly &&
    !c.recoverySheetOpen &&
    !c.recoveryWordsLost &&
    // Only once this visit's sync is done: another device may have set the words up.
    c.sync?.status.lastSyncedAt != null &&
    showRecoveryReminder({
      hasWords: c.hasRecoveryWords,
      entries: c.session?.list().length ?? 0,
      shown,
    })
  useEffect(() => {
    if (!due) return
    setRecoveryReminderShown()
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setOpen(true)
    setShown(true)
  }, [due])
  if (!open) return null
  const close = () => setOpen(false)
  return (
    <ModalSheet label="Keep your diary safe" onClose={close}>
      <div className="stack">
        <Heading>Keep your diary safe</Heading>
        <p>
          Your diary has no recovery words yet. Without them, a forgotten passphrase means it can't
          be opened again.
        </p>
        <button
          type="button"
          className="primary big"
          onClick={() => {
            close()
            c.openRecoverySheet()
          }}
        >
          Save now
        </button>
        <button type="button" className="ghost big" onClick={close}>
          Not now
        </button>
      </div>
    </ModalSheet>
  )
}

/** Asked before something that leaves only the passphrase as a way in. */
export function WordsFirst(props: { text: string; onContinue: () => void; onCancel: () => void }) {
  const c = useController()
  return (
    <ModalSheet label="Save your recovery words first?" onClose={props.onCancel}>
      <div className="stack">
        <Heading>Save your recovery words first?</Heading>
        <p>{props.text}</p>
        <button
          type="button"
          className="primary big"
          onClick={() => {
            props.onCancel()
            c.openRecoverySheet()
          }}
        >
          Save now
        </button>
        <button type="button" className="ghost big danger" onClick={props.onContinue}>
          Continue without recovery words
        </button>
        <button type="button" className="ghost big" onClick={props.onCancel}>
          Cancel
        </button>
      </div>
    </ModalSheet>
  )
}

// ---------------------------------------------------------------- settings

export function RecoveryWordsCard() {
  const c = useController()
  const at = c.vault && recoveryWordsSetUpAt(c.vault)
  const has = c.hasRecoveryWords
  const date = at ? new Date(at) : null
  return (
    <Card id="set-recovery">
      <h2>Recovery words</h2>
      <p className="small" data-testid="recovery-status">
        {has ? (
          date && !Number.isNaN(date.getTime()) ? (
            `Set up on ${date.toLocaleDateString(undefined, { dateStyle: 'medium' })}`
          ) : (
            'Set up'
          )
        ) : (
          <span className="pill pill-warn">Not set up</span>
        )}
      </p>
      <p className="muted small">
        24 words that open your diary if you forget your passphrase.{' '}
        {has
          ? 'If you lost them, make new ones; the old words then stop working.'
          : "Without them, a forgotten passphrase means your diary can't be opened."}
      </p>
      <button className={has ? 'ghost' : 'primary'} onClick={() => c.openRecoverySheet()}>
        {has ? 'Replace recovery words' : 'Save your recovery words'}
      </button>
    </Card>
  )
}
