import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { expect, it } from 'vitest'
import { OLD_DB_NAME } from '../db'
import { deleteOldDatabase, oldDatabaseExists } from './oldDatabase'

it('finds the database from before string ids, and deletes it on request', async () => {
  expect(await oldDatabaseExists()).toBe(false)
  const old = new Dexie(OLD_DB_NAME)
  old.version(1).stores({ recipes: '++id' })
  await old.table('recipes').add({ title: 'x' })
  old.close()
  expect(await oldDatabaseExists()).toBe(true)
  await deleteOldDatabase()
  expect(await oldDatabaseExists()).toBe(false)
})
