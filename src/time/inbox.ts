import { db } from '../db'
import { newId } from '../lib/ids'
import { todayIso } from '../lib/pantry'
import { addDays } from '../lib/expiry'
import { addBlock, type Edit } from './blockEdit'
import { blocksOnDay, isoDateOf } from './blocks'
import { placeBlocks, planWindows, DEFAULT_BUFFER_MIN } from './planDay'
import { resolveWorkHours } from './workHours'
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

export interface Placed {
  date: string
  start: number
  /** True when there was no room left today. */
  tomorrow: boolean
  undo: () => Promise<void>
}

/**
 * "Add to my day": puts the item in the first free gap of today (from now), or tomorrow if today has no room. It becomes a
 * task block, and the inbox item is marked planned. Undo takes both back.
 */
export async function placeInboxItem(item: InboxItem, durationMin: number, now = Date.now()): Promise<Placed | null> {
  const settings = await db.settings.get('settings')
  const hours = resolveWorkHours(settings?.workHours)
  const today = isoDateOf(now)
  for (const [date, from] of [[today, now], [addDays(today, 1), undefined]] as const) {
    const blocks = blocksOnDay(await db.blocks.toArray(), date).filter((b) => !b.done && !b.skipped)
    const { placed } = placeBlocks(blocks, [{ title: item.text, durationMin, kind: 'task' }], planWindows(date, hours, { from }), DEFAULT_BUFFER_MIN)
    if (placed.length === 0) continue
    const block = await addBlock({ title: item.text, start: placed[0].start, durationMin })
    const marked = await markInboxPlanned(item.id)
    return {
      date,
      start: placed[0].start,
      tomorrow: date !== todayIso(new Date(now)),
      undo: async () => {
        await block.undo()
        await marked?.undo()
      },
    }
  }
  return null
}
