import { useEffect, useState } from 'react'
import { db } from '../db'

/** The Dexie Cloud database address, set when the app is built (VITE_DEXIE_CLOUD_URL). Public by design, so it is not a secret. */
export const CLOUD_URL: string | undefined = (import.meta.env.VITE_DEXIE_CLOUD_URL as string | undefined) || undefined

export type SyncStatus = 'offline' | 'syncing' | 'synced' | 'error'

/** The parts of Dexie Cloud's sync state this app reads. */
export interface CloudState {
  phase: 'initial' | 'not-in-sync' | 'pushing' | 'pulling' | 'in-sync' | 'error' | 'offline'
  status: 'not-started' | 'connecting' | 'connected' | 'disconnected' | 'error' | 'offline'
}

/**
 * One word for how sync is going. Being offline is normal and not an error: the app works fully offline and catches up when
 * the connection comes back.
 */
export function mapSyncState(state: CloudState | undefined, online: boolean): SyncStatus {
  if (!online || !state) return 'offline'
  if (state.phase === 'error' || state.status === 'error') return 'error'
  if (state.phase === 'offline' || state.status === 'offline' || state.status === 'disconnected') return 'offline'
  if (state.phase === 'in-sync') return 'synced'
  return 'syncing'
}

export interface SyncInfo {
  /** The app was built with a cloud address. */
  configured: boolean
  signedIn: boolean
  email?: string
  status: SyncStatus
}

/** Sync status for the Settings screen. Without a cloud address it reports as not configured and never touches the network. */
export function useSyncStatus(): SyncInfo {
  const [info, setInfo] = useState<SyncInfo>({ configured: !!CLOUD_URL, signedIn: false, status: 'offline' })
  useEffect(() => {
    if (!CLOUD_URL || !db.cloud) return
    let state: CloudState | undefined
    let signedIn = false
    let email: string | undefined
    const publish = () => setInfo({ configured: true, signedIn, email, status: signedIn ? mapSyncState(state, navigator.onLine) : 'offline' })
    const subs = [
      db.cloud.syncState.subscribe((s) => {
        state = s
        publish()
      }),
      db.cloud.currentUser.subscribe((u) => {
        signedIn = !!u.isLoggedIn
        email = u.email
        publish()
      }),
    ]
    window.addEventListener('online', publish)
    window.addEventListener('offline', publish)
    return () => {
      subs.forEach((s) => s.unsubscribe())
      window.removeEventListener('online', publish)
      window.removeEventListener('offline', publish)
    }
  }, [])
  return info
}

/** Starts sign-in. Dexie Cloud asks for an email and then a one-time code. */
export const signIn = (email?: string) => db.cloud.login(email ? { email } : undefined)
export const signOut = () => db.cloud.logout()
/** Asks for a sync now, for a "Sync now" button. */
export const syncNow = () => db.cloud.sync({ wait: false, purpose: 'push' })
