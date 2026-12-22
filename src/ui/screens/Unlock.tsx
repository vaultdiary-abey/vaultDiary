import { useState, type FormEvent } from 'react'
import { passphraseProblem } from '../../crypto/vault'
import { canTryPasskey } from '../../core/webauthn'
import { ErrorNote, PassphraseInput, PassphraseUser } from '../components'
import { useController } from '../controllerContext'
import { Icon } from '../icons'

/** The primary button's own quiet loading state, so nothing around it moves. */
function BusyButton(props: { busy: boolean; disabled: boolean; label: string; busyLabel: string }) {
  const { busy, label, busyLabel } = props
  return (
    <button
      className="primary big gate-primary"
      type="submit"
      disabled={props.disabled}
      aria-busy={busy}
    >
      {busy ? (
        <>
          <span className="spinner spinner-on-accent" aria-hidden="true" />
          {busyLabel}
        </>
      ) : (
        label
      )}
    </button>
  )
}

export function Unlock() {
  const c = useController()
  const passkeys = canTryPasskey() ? c.passkeysHere() : []
  const [mode, setMode] = useState<'passphrase' | 'words'>('passphrase')
  const [passphrase, setPassphrase] = useState('')
  const [words, setWords] = useState('')
  // Which way the current attempt goes, for the quiet "working" state on the right button.
  const [via, setVia] = useState<'form' | 'passkey'>('form')
  const passkeyBusy = c.busy && via === 'passkey'
  const formBusy = c.busy && via === 'form'
  const noWords = mode === 'words' && !c.hasRecoveryWords

  const passkeyUnlock = () => {
    // Called straight from the tap: Safari needs the user gesture for WebAuthn. A failure
    // leaves its message under the form, with the passphrase field ready.
    setVia('passkey')
    void c.unlockWithPasskey()
  }

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (c.busy) return
    setVia('form')
    if (mode === 'passphrase') {
      const ok = await c.unlock(passphrase)
      if (ok) setPassphrase('')
    } else {
      const ok = await c.unlockWithWords(words)
      if (ok) setWords('')
    }
  }

  const switchMode = () => {
    c.clearError()
    setVia('form')
    // Another device may have set words up since this one last synced.
    if (mode === 'passphrase') void c.refreshVaultFromDrive()
    setMode(mode === 'passphrase' ? 'words' : 'passphrase')
  }

  if (noWords) {
    return (
      <>
        <div className="gate-intro">
          <h1>No recovery words</h1>
          <p className="gate-lead" data-testid="no-words">
            No recovery words were set up for this diary, so only your passphrase can open it.
          </p>
          {c.account?.email && <p className="gate-account">{c.account.email}</p>}
        </div>
        <ErrorNote message={c.error} onClose={() => c.clearError()} />
        <button type="button" className="primary big gate-primary" onClick={switchMode}>
          Use my passphrase instead
        </button>
        <DriveCheck />
      </>
    )
  }

  return (
    <>
      <div className="gate-intro">
        <h1>Welcome back</h1>
        <p className="gate-lead">
          {mode === 'passphrase'
            ? 'Your diary is locked. Enter your passphrase to open it.'
            : 'Use the 24 recovery words you wrote down.'}
        </p>
        {c.account?.email && <p className="gate-account">{c.account.email}</p>}
      </div>
      <form key={mode} onSubmit={submit} className="stack gate-form" noValidate>
        {mode === 'passphrase' ? (
          <>
            <PassphraseUser />
            <PassphraseInput
              id="unlock-pass"
              label="Passphrase"
              value={passphrase}
              onChange={setPassphrase}
              autoComplete="current-password"
              autoFocus
              busy={c.busy}
              describedBy={c.error ? 'unlock-error' : undefined}
              invalid={!!c.error}
            />
          </>
        ) : (
          <div className="field">
            <label htmlFor="unlock-words">Your 24 recovery words</label>
            <textarea
              id="unlock-words"
              rows={5}
              value={words}
              onChange={(e) => setWords(e.target.value)}
              autoCapitalize="off"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              autoFocus
              readOnly={c.busy}
              placeholder="word1 word2 word3 …"
              aria-describedby={c.error ? 'unlock-error words-hint' : 'words-hint'}
            />
            <p className="hint" id="words-hint">
              Separate them with spaces or new lines. You'll choose a new passphrase next.
            </p>
          </div>
        )}
        <ErrorNote id="unlock-error" message={c.error} onClose={() => c.clearError()} />
        <BusyButton busy={formBusy} disabled={c.busy} label="Unlock" busyLabel="Unlocking…" />
        <p className="gate-wait" aria-live="polite">
          {formBusy ? 'A short wait, on purpose: it slows down guessing.' : ''}
        </p>
      </form>
      {mode === 'words' && c.error && !c.busy && <DriveCheck />}
      {passkeys.length > 0 && mode === 'passphrase' && (
        <div className="gate-alt">
          <span className="gate-or">or</span>
          <button
            type="button"
            className="ghost big gate-passkey"
            onClick={passkeyUnlock}
            disabled={c.busy}
            aria-busy={passkeyBusy}
          >
            {passkeyBusy ? (
              <>
                <span className="spinner" aria-hidden="true" />
                Waiting for your passkey…
              </>
            ) : (
              <>
                <Icon name="key" size={18} /> Unlock with passkey
              </>
            )}
          </button>
          <p className="sr-only" role="status">
            {passkeyBusy ? 'Waiting for your passkey…' : ''}
          </p>
        </div>
      )}
      <div className="gate-links">
        <button type="button" className="link quiet-link" onClick={switchMode}>
          {mode === 'passphrase' ? 'Use recovery words instead' : 'Use your passphrase instead'}
        </button>
      </div>
    </>
  )
}

/** Words set up on another device work here only once this device has seen them. */
function DriveCheck() {
  const c = useController()
  return (
    <div className="gate-links">
      <button
        type="button"
        className="link quiet-link"
        disabled={c.busy || !c.online}
        onClick={() => void c.checkDriveForWords()}
      >
        {c.busy ? 'Checking Google Drive…' : 'Set up on another device? Check Google Drive'}
      </button>
    </div>
  )
}

export function ResetPassphrase() {
  const c = useController()
  const [p1, setP1] = useState('')
  const [p2, setP2] = useState('')
  const problem = p1 ? passphraseProblem(p1) : null
  const mismatch = p2 && p1 !== p2

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (passphraseProblem(p1) || p1 !== p2) return
    await c.setNewPassphrase(p1)
  }

  return (
    <>
      <div className="gate-intro">
        <h1>Choose a new passphrase</h1>
        <p className="gate-lead">
          Your recovery words worked. Set a new passphrase to finish unlocking. Your recovery words
          stay the same.
        </p>
      </div>
      <form onSubmit={submit} className="stack gate-form">
        <PassphraseUser />
        <PassphraseInput
          id="np1"
          label="New passphrase"
          value={p1}
          onChange={setP1}
          autoComplete="new-password"
          autoFocus
          busy={c.busy}
          describedBy={problem ? 'np1-hint' : undefined}
        />
        {problem && (
          <p className="hint warn" id="np1-hint">
            {problem}
          </p>
        )}
        <PassphraseInput
          id="np2"
          label="Repeat it"
          value={p2}
          onChange={setP2}
          autoComplete="new-password"
          busy={c.busy}
          describedBy={mismatch ? 'np2-hint' : undefined}
        />
        {mismatch && (
          <p className="hint warn" id="np2-hint">
            The two passphrases don't match.
          </p>
        )}
        <ErrorNote message={c.error} onClose={() => c.clearError()} />
        <button
          className="primary big gate-primary"
          type="submit"
          disabled={c.busy || !!problem || !p1 || p1 !== p2}
          aria-busy={c.busy}
        >
          {c.busy ? (
            <>
              <span className="spinner spinner-on-accent" aria-hidden="true" />
              Saving…
            </>
          ) : (
            'Save and unlock'
          )}
        </button>
      </form>
      <div className="gate-links">
        <button type="button" className="link quiet-link" onClick={() => void c.lock()}>
          Cancel
        </button>
      </div>
    </>
  )
}
