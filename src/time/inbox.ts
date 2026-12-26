import { db } from '../db'
import { newId } from '../lib/ids'
import type { Edit } from './blockEdit'
import type { InboxItem } from './types'

/** Captures a thought. No category, no date: just the words. Returns an Edit so it can be taken back. */
export async function addInboxItem(text: string): Promise<Edit | undefined> {
  const clean = text.trim()
  if (!clean) return undefined
  const id = newId()
  await db.inbox.add({ id, text: clean, createdAt: Date.now(), status: 'open' })
  return { id, undo: async () => void (await db.inbox.delete(id)) }
}

async function change(id: string, changes: Partial<InboxItem>): Promise<Edit | undefined> {
  const before = await db.inbox.get(id)
  if (!before) return undefined
  await db.inbox.update(id, changes)
  return { id, undo: async () => void (await db.inbox.put(before)) }
}

/** Keeps it, but out of the way when you plan. */
export const laterInboxItem = (id: string) => change(id, { later: true })
export const reopenInboxItem = (id: string) => change(id, { later: false })
export const dropInboxItem = (id: string) => change(id, { status: 'dropped' })
export const markInboxPlanned = (id: string) => change(id, { status: 'planned', later: false })

/** What the plan can offer: open items you have not put off, oldest first. */
export const planInbox = (items: InboxItem[]) => items.filter((i) => i.status === 'open' && !i.later).sort((a, b) => a.createdAt - b.createdAt)
