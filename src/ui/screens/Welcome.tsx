import { CLIENT_ID, CLIENT_ID_PROBLEM } from '../../core/config'
import { ErrorNote, Spinner } from '../components'
import { useController } from '../controllerContext'
import { Icon, type IconName } from '../icons'

export function Unconfigured() {
  return (
    <>
      <div className="gate-intro">
        <h1>Almost ready</h1>
        <p className="gate-lead">{CLIENT_ID_PROBLEM}</p>
      </div>
      <p className="gate-text">
        Put the client ID from Google Cloud (APIs &amp; Services → Credentials) into{' '}
        <code>VITE_GOOGLE_CLIENT_ID</code> — in <code>.env.local</code> for <code>npm run dev</code>
        (then restart it), or in the repository variable <code>GOOGLE_CLIENT_ID</code> for deployed
        builds. See SETUP.md.
      </p>
    </>
  )
}

const PROMISES: [IconName, string][] = [
  ['lock', 'Only you can read it: everything is encrypted before it leaves this device.'],
  [
    'cloudOk',
    'Stored in a hidden, private area of your own Google Drive that only Vault Diary can use.',
  ],
  ['cloudOff', 'Works offline once set up.'],
]

export function Welcome() {
  const c = useController()
  const loading = c.online && !c.auth.ready && !!CLIENT_ID
  return (
    <>
      <div className="gate-intro">
        <h1>A quiet place to write</h1>
        <p className="gate-lead">
          A private diary, encrypted on this device and stored in your own Google Drive.
        </p>
      </div>
      <ul className="gate-promises">
        {PROMISES.map(([icon, text]) => (
          <li key={icon}>
            <span className="gate-promise-icon" aria-hidden="true">
              <Icon name={icon} size={18} />
            </span>
            <span>{text}</span>
          </li>
        ))}
      </ul>
      <ErrorNote message={c.error} onClose={() => c.clearError()} />
      {!c.online && (
        <p className="note note-warn gate-note">
          You're offline. Connect to sign in the first time.
        </p>
      )}
      <button
        className="primary big gate-primary"
        disabled={!c.online || !c.auth.ready}
        aria-busy={loading}
        onClick={() => void c.signIn()}
      >
        Get started
      </button>
      <p className="gate-wait" role="status">
        {loading
          ? 'Loading Google sign-in…'
          : "You'll sign in with Google. If you already use Vault Diary, your diary opens."}
      </p>
      <div className="gate-links">
        <a className="quiet-link" href="./recovery.html" download>
          Download the offline recovery tool
        </a>
      </div>
    </>
  )
}

export function Finding() {
  return (
    <>
      <div className="gate-intro">
        <h1>Finding your diary</h1>
      </div>
      <Spinner label="Looking for your diary in Google Drive…" />
    </>
  )
}
