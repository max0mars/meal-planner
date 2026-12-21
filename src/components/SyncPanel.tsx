import { useId, useState } from 'react'
import { Cloud } from 'lucide-react'
import { signIn, signOut, syncNow, useSyncStatus, type SyncStatus } from '../lib/cloud'

const STATUS_TEXT: Record<SyncStatus, string> = {
  synced: 'Up to date on all your devices.',
  syncing: 'Syncing…',
  offline: 'Offline. Changes are kept on this device and sync when you are back online.',
  error: 'Sync ran into a problem. Your data is safe on this device. Try again in a moment.',
}

/** Account and sync: sign in with an email and a one-time code, and see whether this device is up to date. */
export default function SyncPanel() {
  const info = useSyncStatus()
  const [email, setEmail] = useState('')
  const field = useId()
  return (
    <>
      <div className="block-head">
        <h2>Sync between devices</h2>
        <p>Keep your phone, computer and wall display on the same data. It still works with no connection, and catches up later.</p>
      </div>
      {!info.configured ? (
        <p className="hint">Sync is not set up for this copy of the app.</p>
      ) : info.signedIn ? (
        <div className="notice" role="status" aria-label="Sync status">
          <p>
            <Cloud size={18} aria-hidden /> Signed in as <strong>{info.email}</strong>
          </p>
          <p>{STATUS_TEXT[info.status]}</p>
          <div className="filters">
            <button type="button" onClick={() => syncNow()}>
              Sync now
            </button>
            <button type="button" onClick={() => signOut()}>
              Sign out
            </button>
          </div>
        </div>
      ) : (
        <form
          className="field"
          onSubmit={(e) => {
            e.preventDefault()
            signIn(email.trim() || undefined)
          }}
        >
          <label htmlFor={field}>Your email</label>
          <input id={field} className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" placeholder="you@example.com" />
          <p className="hint">You will be sent a one-time code. Before your first sign-in, it is a good habit to save a backup (below).</p>
          <button type="submit" className="btn-outline">
            Sign in to sync
          </button>
        </form>
      )}
    </>
  )
}
