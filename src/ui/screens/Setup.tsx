import { useState, type FormEvent } from 'react'
import { passphraseProblem } from '../../crypto/vault'
import { normaliseWords } from '../../crypto/bip39'
import { ErrorNote, PassphraseInput } from '../components'
import { useController } from '../controllerContext'
import { GateSteps } from '../Gate'
import { Icon } from '../icons'
import { printRecoverySheet } from '../print'
import { RecoverySheet } from './RecoverySheet'

type Step = 'notice' | 'intro' | 'passphrase' | 'words' | 'confirm'

const STEP_NUMBER = { notice: 0, intro: 0, passphrase: 1, words: 2, confirm: 3 } as const

function pickThree(): number[] {
  const picks = new Set<number>()
  const buf = new Uint32Array(1)
  while (picks.size < 3) {
    crypto.getRandomValues(buf)
    picks.add(buf[0] % 24)
  }
  return [...picks].sort((a, b) => a - b)
}

/** The primary button with its own quiet working state, so nothing around it moves. */
function WorkingButton(props: {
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

export function Setup() {
  const c = useController()
  // Hidden storage has no vault. Someone whose diary is elsewhere (another device, or the old
  // visible folder the app can no longer see) must not start an empty one by mistake.
  const [step, setStep] = useState<Step>('notice')
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const [wroteDown, setWroteDown] = useState(false)
  const [answers, setAnswers] = useState<string[]>(['', '', ''])
  const [confirmError, setConfirmError] = useState<string | null>(null)
  const words = c.pendingSetup?.recoveryWords ?? []
  const [picks, setPicks] = useState(pickThree)

  if (c.readOnly) {
    return (
      <div className="gate-intro">
        <h1>No vault yet</h1>
        <p className="gate-lead">
          This is a read-only copy of Vault Diary. Create your vault in the main app first.
        </p>
      </div>
    )
  }

  const problem = p1 ? passphraseProblem(p1) : null
  const mismatch = !!p2 && p1 !== p2

  const submitPassphrase = async (e: FormEvent) => {
    e.preventDefault()
    if (passphraseProblem(p1) || p1 !== p2) return
    await c.beginSetup(p1)
    setP1('')
    setP2('')
    setStep('words')
  }

  const submitConfirm = async (e: FormEvent) => {
    e.preventDefault()
    const ok = picks.every((index, i) => normaliseWords(answers[i])[0] === words[index])
    if (!ok) {
      setConfirmError("At least one word doesn't match. Check what you wrote down.")
      return
    }
    setConfirmError(null)
    await c.finishSetup()
  }

  const startOver = (
    <div className="gate-links">
      <button
        type="button"
        className="link quiet-link"
        onClick={() => {
          c.cancelSetup()
          setStep('intro')
        }}
      >
        Start over
      </button>
    </div>
  )

  return (
    <div className="gate-step-body" key={step}>
      {step !== 'intro' && step !== 'notice' && <GateSteps current={STEP_NUMBER[step]} />}

      {step === 'notice' && (
        <>
          <div className="gate-intro">
            <h1>No diary here yet</h1>
            <p className="gate-lead" data-testid="create-notice">
              Already use Vault Diary on another device? Open it there first. Creating a new vault
              here starts an empty diary.
            </p>
          </div>
          <ErrorNote message={c.error} onClose={() => c.clearError()} />
          <button className="primary big gate-primary" onClick={() => setStep('intro')}>
            Create new vault
          </button>
          <div className="gate-links">
            <button type="button" className="link quiet-link" onClick={() => c.leaveSetup()}>
              Cancel
            </button>
          </div>
        </>
      )}

      {step === 'intro' && (
        <>
          <div className="gate-intro">
            <h1>Create your vault</h1>
            <p className="gate-lead">
              Three short steps, and your diary is ready. Everything you write is locked with a key
              that only you hold.
            </p>
          </div>
          <ol className="gate-plan">
            <li>
              <span className="gate-plan-num" aria-hidden="true">
                1
              </span>
              <span>
                <strong>Choose a passphrase.</strong> You'll type it to open your diary.
              </span>
            </li>
            <li>
              <span className="gate-plan-num" aria-hidden="true">
                2
              </span>
              <span>
                <strong>Write down 24 recovery words.</strong> They open your diary if you ever
                forget the passphrase.
              </span>
            </li>
            <li>
              <span className="gate-plan-num" aria-hidden="true">
                3
              </span>
              <span>
                <strong>Check three of the words.</strong> So you know your copy is right.
              </span>
            </li>
          </ol>
          <p className="note gate-callout">
            <Icon name="key" size={18} />
            <span>
              There is no "reset password" email. If you lose both your passphrase and your recovery
              words, nobody can recover your diary: not Vault Diary, not Google.
            </span>
          </p>
          <button className="primary big gate-primary" onClick={() => setStep('passphrase')}>
            Start
          </button>
        </>
      )}

      {step === 'passphrase' && (
        <>
          <form className="stack gate-form" onSubmit={submitPassphrase}>
            <div className="gate-intro">
              <h1>Choose a passphrase</h1>
              <p className="gate-lead">
                You'll type this to unlock your diary. A few unrelated words are strong and easy to
                remember.
              </p>
            </div>
            <PassphraseInput
              id="sp1"
              label="Passphrase"
              value={p1}
              onChange={setP1}
              autoComplete="new-password"
              autoFocus
              busy={c.busy}
              describedBy={problem ? 'sp1-hint' : undefined}
            />
            {problem && (
              <p className="hint warn" id="sp1-hint">
                {problem}
              </p>
            )}
            <PassphraseInput
              id="sp2"
              label="Repeat passphrase"
              value={p2}
              onChange={setP2}
              autoComplete="new-password"
              busy={c.busy}
              describedBy={mismatch ? 'sp2-hint' : undefined}
            />
            {mismatch && (
              <p className="hint warn" id="sp2-hint">
                The two passphrases don't match.
              </p>
            )}
            <WorkingButton
              busy={c.busy}
              disabled={!p1 || !!problem || p1 !== p2}
              label="Continue"
              busyLabel="Generating keys…"
            />
          </form>
          {startOver}
        </>
      )}

      {step === 'words' && (
        <>
          <div className="stack">
            <div className="gate-intro">
              <h1>Your recovery words</h1>
              <p className="gate-lead">
                These 24 words are the spare key to your diary. If you ever forget your passphrase,
                they are the only way back in.
              </p>
            </div>
            <ul className="gate-why">
              <li>Write them on paper, in order, and keep them somewhere safe.</li>
              <li>Anyone with these words can open your diary, so don't share them.</li>
              <li>
                <strong>They are shown only once.</strong>
              </li>
            </ul>
            <ol className="word-grid" aria-label="Your 24 recovery words, in order">
              {words.map((w, i) => (
                <li key={i}>
                  <span className="word-num">{i + 1}</span> {w}
                </li>
              ))}
            </ol>
            <button className="ghost" onClick={() => printRecoverySheet()}>
              Print recovery sheet
            </button>
            <label className="check gate-check">
              <input
                type="checkbox"
                checked={wroteDown}
                onChange={(e) => setWroteDown(e.target.checked)}
              />
              I have written down or printed all 24 words.
            </label>
            <button
              className="primary big gate-primary"
              disabled={!wroteDown}
              onClick={() => {
                setAnswers(['', '', ''])
                setPicks(pickThree())
                setStep('confirm')
              }}
            >
              Continue
            </button>
            <RecoverySheet words={words} />
          </div>
          {startOver}
        </>
      )}

      {step === 'confirm' && (
        <form className="stack gate-form" onSubmit={submitConfirm}>
          <div className="gate-intro">
            <h1>Check your words</h1>
            <p className="gate-lead">
              Type these three words from your list. It shows your copy is right before you rely on
              it.
            </p>
          </div>
          <div className="gate-word-checks">
            {picks.map((index, i) => (
              <div className="field" key={index}>
                <label htmlFor={`cw${i}`}>Word #{index + 1}</label>
                <input
                  id={`cw${i}`}
                  value={answers[i]}
                  onChange={(e) =>
                    setAnswers(answers.map((a, j) => (j === i ? e.target.value : a)))
                  }
                  autoCapitalize="off"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  autoFocus={i === 0}
                  readOnly={c.busy}
                />
              </div>
            ))}
          </div>
          <ErrorNote message={confirmError} />
          <ErrorNote message={c.error} onClose={() => c.clearError()} />
          <WorkingButton
            busy={c.busy}
            disabled={answers.some((a) => !a.trim())}
            label="Create vault"
            busyLabel="Saving your vault to Google Drive…"
          />
          <div className="gate-links">
            <button
              type="button"
              className="link quiet-link"
              disabled={c.busy}
              onClick={() => setStep('words')}
            >
              Show the words again
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
