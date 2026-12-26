import { db } from '../db'
import { addDays } from '../lib/expiry'
import { newId } from '../lib/ids'
import { addBlock, completeBlock, deleteBlock, extendBlock, moveBlock, skipBlock, startBlock, type Edit } from './blockEdit'
import { MINUTE, atTime, isoDateOf } from './blocks'
import { routineBlock, routineBlockId } from './routines'
import { partOf, weekStart } from './schedule'
import type { DayHours, DayPart, LooseTask, TimeBlock } from './types'
import { blockChanged, blockDeleted } from './writeBack'

export type NewTask = Pick<LooseTask, 'title'> & Partial<Omit<LooseTask, 'id' | 'title' | 'status' | 'updatedAt'>>
/** Where a task goes: a day (and maybe a part of it), or some time this week. */
export type Place = { date: string; part?: DayPart } | { week: string }

/** Adds a loose task. A routine always gets the same id on the same day, so it is only ever there once. */
export async function addTask(input: NewTask): Promise<Edit> {
  const id = input.routineId && input.date ? routineBlockId(input.routineId, input.date) : newId()
  const before = await db.tasks.get(id)
  await db.tasks.put({ kind: 'task', status: 'open', order: Date.now(), ...input, title: input.title.trim(), id })
  const inbox = input.inboxId ? await db.inbox.get(input.inboxId) : undefined
  if (inbox) await db.inbox.update(inbox.id, { status: 'planned', later: false })
  return {
    id,
    undo: async () => {
      if (before) await db.tasks.put(before)
      else await db.tasks.delete(id)
      if (inbox) await db.inbox.put(inbox)
    },
  }
}

/**
 * Routines are not stored until something happens to one. This stores a routine's place on a day, as the block or loose task
 * it shows as, so the change has something to change.
 */
async function store(b: Pick<TimeBlock, 'id' | 'routineId' | 'start'>, date: string): Promise<void> {
  if (!b.routineId || (await db.blocks.get(b.id)) || (await db.tasks.get(b.id))) return
  const r = await db.routines.get(b.routineId)
  if (!r) return
  if (r.time) await db.blocks.add(routineBlock(r, date))
  else await db.tasks.add({ id: b.id, title: r.title, kind: r.kind, date, part: r.part, durationMin: r.durationMin, important: r.important, routineId: r.id, status: 'open', order: 0 })
}

/** Turns a loose task into a block with a real time. Undo puts it back as it was. */
async function promote(b: TimeBlock, changes: Partial<TimeBlock>): Promise<Edit> {
  await store(b, isoDateOf(b.start))
  const task = await db.tasks.get(b.id)
  const { loose: _l, spilled: _s, updatedAt: _u, mealKey: _m, batchId: _b, href: _h, ...rest } = b
  await db.transaction('rw', db.blocks, db.tasks, async () => {
    await db.blocks.put({ ...rest, ...changes })
    await db.tasks.delete(b.id)
  })
  blockChanged(b.id)
  return {
    id: b.id,
    undo: async () => {
      const now = await db.blocks.get(b.id)
      await db.transaction('rw', db.blocks, db.tasks, async () => {
        await db.blocks.delete(b.id)
        if (task) await db.tasks.put(task)
      })
      if (now) blockDeleted(now)
    },
  }
}

const stored = async (b: TimeBlock) => store(b, isoDateOf(b.start))

/** Starting it now is what gives a loose task its real time. */
export async function startItem(b: TimeBlock, now = Date.now()): Promise<Edit | undefined> {
  if (b.loose) return promote(b, { start: now, actualStart: now })
  await stored(b)
  return startBlock(b.id, now)
}

export async function finishItem(b: TimeBlock, now = Date.now()): Promise<Edit | undefined> {
  // ticked off without Start: it ended now, and how long it took is not known
  if (b.loose) return promote(b, { start: Math.min(b.start, now - b.durationMin * MINUTE), done: true, actualEnd: now })
  await stored(b)
  return completeBlock(b.id, now)
}

export async function extendItem(b: TimeBlock, minutes: number, now = Date.now()): Promise<Edit | undefined> {
  await stored(b)
  if (b.loose) {
    const before = await db.tasks.get(b.id)
    if (!before) return undefined
    await db.tasks.update(b.id, { durationMin: b.durationMin + minutes })
    return { id: b.id, undo: async () => void (await db.tasks.put(before)) }
  }
  // more time means from now, when it has already run over
  const over = Math.max(0, Math.ceil((now - b.start) / MINUTE) - b.durationMin)
  return extendBlock(b.id, over + minutes)
}

/** Sets an exact time. It no longer moves by itself. */
export async function pinItem(b: TimeBlock, start: number): Promise<Edit | undefined> {
  if (b.loose) return promote(b, { start, auto: undefined, part: b.part })
  await stored(b)
  return moveBlock(b.id, start)
}

/** Takes a stored block off the clock, into a loose task with the same id. */
async function demote(b: TimeBlock, place: Place): Promise<Edit> {
  await stored(b)
  const before = await db.blocks.get(b.id)
  const task: LooseTask = {
    id: b.id, title: b.title, kind: b.kind, durationMin: b.durationMin, okAtWork: b.okAtWork, important: b.important, prepMin: b.prepMin, routineId: b.routineId,
    status: 'open', order: Date.now(), ...place,
  }
  await db.transaction('rw', db.blocks, db.tasks, async () => {
    await db.tasks.put(task)
    await db.blocks.delete(b.id)
  })
  if (before) blockDeleted(before)
  return {
    id: b.id,
    undo: async () => {
      await db.transaction('rw', db.blocks, db.tasks, async () => {
        await db.tasks.delete(b.id)
        if (before) await db.blocks.put({ ...before, externalId: undefined })
      })
      blockChanged(b.id)
    },
  }
}

/** Lets the app choose the time again, in the part of the day it is in now. */
export const unpinItem = (b: TimeBlock, hours?: DayHours) => demote(b, { date: isoDateOf(b.start), part: b.part ?? partOf(b.start, hours) })

/** Moves a loose task to another day, part of the day, or "this week". */
export async function placeTask(id: string, place: Place): Promise<Edit | undefined> {
  const before = await db.tasks.get(id)
  if (!before) return undefined
  await db.tasks.put({ ...before, date: undefined, week: undefined, part: undefined, ...place })
  return { id, undo: async () => void (await db.tasks.put(before)) }
}

/** Moves anything on the day. A pinned time is given up, because it was for the other day. */
export async function moveItem(b: TimeBlock, place: Place): Promise<Edit | undefined> {
  if (!b.loose && b.kind === 'event' && 'date' in place && !place.part) {
    // an appointment keeps its time of day
    const at = new Date(b.start)
    return pinItem(b, atTime(place.date, `${at.getHours()}:${at.getMinutes()}`))
  }
  if (!b.loose) return demote(b, place)
  await stored(b)
  return placeTask(b.id, 'week' in place ? place : { part: b.part, ...place })
}

/** Lets it go. A routine is only skipped for the day. */
export async function dropItem(b: TimeBlock): Promise<Edit | undefined> {
  await stored(b)
  if (b.loose) return dropTask(b.id)
  return b.routineId ? skipBlock(b.id) : deleteBlock(b.id)
}

export async function dropTask(id: string): Promise<Edit | undefined> {
  const before = await db.tasks.get(id)
  if (!before) return undefined
  await db.tasks.update(id, { status: 'dropped' })
  return { id, undo: async () => void (await db.tasks.put(before)) }
}

export async function updateTask(id: string, changes: Partial<LooseTask>): Promise<Edit | undefined> {
  const before = await db.tasks.get(id)
  if (!before) return undefined
  await db.tasks.update(id, changes)
  return { id, undo: async () => void (await db.tasks.put(before)) }
}

/** Changes what something is, wherever it is stored. */
export async function editItem(b: TimeBlock, changes: Partial<Pick<TimeBlock, 'title' | 'durationMin' | 'okAtWork' | 'important' | 'prepMin'>>): Promise<Edit | undefined> {
  await stored(b)
  if (b.loose) return updateTask(b.id, changes)
  const before = await db.blocks.get(b.id)
  if (!before) return undefined
  await db.blocks.update(b.id, changes)
  blockChanged(b.id)
  return {
    id: b.id,
    undo: async () => {
      await db.blocks.put(before)
      blockChanged(b.id)
    },
  }
}

/** Something at a set time: an appointment, or a task you pinned. */
export const addPinned = (input: Parameters<typeof addBlock>[0]) => addBlock(input)

/** Tasks put off by the old day planner become loose tasks on that day. Runs once: it clears what it moves. */
export async function moveCarryOver(): Promise<void> {
  await db.transaction('rw', db.settings, db.tasks, async () => {
    const old = (await db.settings.get('settings'))?.planCarryOver
    if (!old) return
    // the same ids on every device, so two of them doing this at once is still one copy
    await db.tasks.bulkPut(old.items.map((i, n) => ({ id: `carry:${old.date}:${n}`, ...i, date: old.date, status: 'open' as const, order: n })))
    await db.settings.update('settings', { planCarryOver: undefined })
  })
}

export const thisWeek = (today: string) => weekStart(today)
export const nextWeek = (today: string) => addDays(weekStart(today), 7)

/** An edit to a planned cook, with Undo. */
export async function batchEdit(id: string, action: () => PromiseLike<unknown>): Promise<Edit> {
  const before = await db.batches.get(id)
  await action()
  return { id, undo: async () => void (before && (await db.batches.put(before))) }
}
