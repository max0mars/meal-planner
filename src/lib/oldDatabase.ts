import Dexie from 'dexie'
import { OLD_DB_NAME } from '../db'

/** True when the database the app used before string ids is still in this browser. */
export async function oldDatabaseExists(): Promise<boolean> {
  try {
    return await Dexie.exists(OLD_DB_NAME)
  } catch {
    return false
  }
}

/** Deletes the database the app used before string ids. Nothing in the app reads it any more. */
export function deleteOldDatabase(): Promise<void> {
  return Dexie.delete(OLD_DB_NAME)
}
