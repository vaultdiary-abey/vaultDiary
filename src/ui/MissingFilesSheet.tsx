// Shown before an encrypted copy that would be incomplete: some photos or files were added on
// another device that hasn't uploaded them to Google Drive yet.
import { describeFiles, type CopyPlan } from '../core/encryptedCopy'
import { formatBytes } from '../lib/download'
import { Spinner } from './components'
import { ModalSheet } from './ModalSheet'

const NAMES_SHOWN = 5

export function MissingFilesSheet({
  plan,
  checking,
  onCheckAgain,
  onContinue,
  onCancel,
}: {
  plan: CopyPlan
  checking: boolean
  onCheckAgain: () => void
  onContinue: () => void
  onCancel: () => void
}) {
  const { missing } = plan
  const more = missing.length - NAMES_SHOWN
  const them = missing.length === 1 ? 'it' : 'them'
  return (
    <ModalSheet label="This copy would be incomplete" onClose={onCancel}>
      <div className="stack">
        <h2>This copy would be incomplete</h2>
        <p>
          <strong>
            {describeFiles(missing)} ({formatBytes(plan.missingBytes)})
          </strong>{' '}
          {missing.length === 1 ? "isn't" : "aren't"} in Google Drive yet, so the copy can't include{' '}
          {them}.
        </p>
        <ul className="missing-files small muted">
          {missing.slice(0, NAMES_SHOWN).map((a) => (
            <li key={a.fileId}>
              {a.name} ({formatBytes(a.size)})
            </li>
          ))}
          {more > 0 && <li>and {more} more</li>}
        </ul>
        <p className="small">
          Open Vault Diary on the device where you added {them}, keep it open until everything is
          uploaded, then check again here.
        </p>
        {checking ? (
          <Spinner label="Checking Google Drive…" />
        ) : (
          <>
            <button type="button" className="primary big" onClick={onCheckAgain}>
              Check again
            </button>
            <button type="button" className="ghost big" onClick={onContinue}>
              Continue without {them} ({formatBytes(plan.bytes)})
            </button>
            <button type="button" className="ghost big" onClick={onCancel}>
              Cancel
            </button>
          </>
        )}
      </div>
    </ModalSheet>
  )
}
