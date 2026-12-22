import { useState, type FormEvent } from 'react'
import { passphraseProblem } from '../../crypto/vault'
import { ErrorNote, PassphraseInput, PassphraseUser, Spinner, WorkingButton } from '../components'
import { useController } from '../controllerContext'
import { GateStep } from '../Gate'

/** Signed in, and Google Drive has no diary yet: choose a passphrase, and it is made. */
export function Setup() {
  const c = useController()
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')

  if (c.readOnly) {
    return (
      <div className="gate-intro">
        <h1>No diary yet</h1>
        <p className="gate-lead">
          This is a read-only copy of Vault Diary. Create your diary in the main app first.
        </p>
      </div>
    )
  }

  if (c.busy || c.pendingSetup) return <GettingReady />

  const problem = p1 ? passphraseProblem(p1) : null
  const mismatch = !!p2 && p1 !== p2

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (passphraseProblem(p1) || p1 !== p2) return
    setP1('')
    setP2('')
    await c.createDiary(p1)
  }

  return (
    <div className="gate-step-body">
      <GateStep current={1} />
      <form className="stack gate-form" onSubmit={submit}>
        <div className="gate-intro">
          <h1>Choose a passphrase</h1>
          <p className="gate-lead">
            There's no diary in your Google Drive yet, so let's make one. Your passphrase locks it,
            so only you can open it.
          </p>
        </div>
        <PassphraseUser />
        <PassphraseInput
          id="sp1"
          label="Passphrase"
          value={p1}
          onChange={setP1}
          autoComplete="new-password"
          autoFocus
          describedBy={problem ? 'sp1-hint' : 'sp1-tip'}
        />
        {problem ? (
          <p className="hint warn" id="sp1-hint">
            {problem}
          </p>
        ) : (
          <p className="hint" id="sp1-tip">
            A few unrelated words are strong and easy to remember.
          </p>
        )}
        <PassphraseInput
          id="sp2"
          label="Repeat passphrase"
          value={p2}
          onChange={setP2}
          autoComplete="new-password"
          describedBy={mismatch ? 'sp2-hint' : undefined}
        />
        {mismatch && (
          <p className="hint warn" id="sp2-hint">
            The two passphrases don't match.
          </p>
        )}
        <p className="hint">If you forget your passphrase, we can't get it back for you.</p>
        <ErrorNote message={c.error} onClose={() => c.clearError()} />
        <WorkingButton
          busy={false}
          disabled={!p1 || !!problem || p1 !== p2}
          label="Continue"
          busyLabel=""
        />
      </form>
      <p className="gate-wait" data-testid="create-notice">
        Already use Vault Diary on another device? Open it there first: continuing here starts an
        empty diary.
      </p>
      <div className="gate-links">
        <button type="button" className="link quiet-link" onClick={() => c.leaveSetup()}>
          Cancel
        </button>
      </div>
    </div>
  )
}

/** Makes the diary and saves it; if saving fails, "Try again" saves the same one. */
function GettingReady() {
  const c = useController()
  return (
    <div className="gate-step-body">
      <GateStep current={2} />
      <div className="gate-intro">
        <h1>Getting your diary ready</h1>
        <p className="gate-lead">Saving it to your Google Drive. This takes a few seconds.</p>
      </div>
      {c.busy ? (
        <Spinner label="Saving your diary…" />
      ) : (
        <>
          <ErrorNote message={c.error} />
          <button className="primary big gate-primary" onClick={() => void c.retrySetup()}>
            Try again
          </button>
          <div className="gate-links">
            <button type="button" className="link quiet-link" onClick={() => c.cancelSetup()}>
              Choose another passphrase
            </button>
          </div>
        </>
      )}
    </div>
  )
}
