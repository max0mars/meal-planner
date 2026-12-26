import { db } from '../db'
import { newId } from '../lib/ids'
import type { TimeBlock } from './types'
import { blockChanged, blockDeleted } from './writeBack'

/** Everything you can set on a new block. */
export type NewBlock = Pick<TimeBlock, 'title' | 'start' | 'durationMin'> & Partial<Pick<TimeBlock, 'kind' | 'location' | 'routineId' | 'source' | 'externalId' | 'actualStart' | 'auto' | 'okAtWork' | 'important' | 'prepMin' | 'part'>>

/** A change that can be taken back. `undo` puts the block exactly as it was. */
export interface Edit {
  id: string
  undo: () => Promise<void>
}

/** Writes the old row back (or removes the new one), so Undo restores everything, including what the database stamped. */
const restore = (id: string, before: TimeBlock | undefined) => async () => {
  if (before) {
    await db.blocks.put(before)
    blockChanged(id)
  } else {
    const now = await db.blocks.get(id)
    await db.blocks.delete(id)
    if (now) blockDeleted(now)
  }
}

async function change(id: string, changes: Partial<TimeBlock>): Promise<Edit | undefined> {
  const before = await db.blocks.get(id)
  if (!before) return undefined
  await db.blocks.update(id, changes)
  blockChanged(id)
  return { id, undo: restore(id, before) }
}

export async function addBlock(input: NewBlock): Promise<Edit> {
  const id = newId()
  await db.blocks.add({ kind: 'task', source: 'local', ...input, id })
  blockChanged(id)
  return { id, undo: restore(id, undefined) }
}

export const moveBlock = (id: string, start: number) => change(id, { start })

export const resizeBlock = (id: string, durationMin: number) => change(id, { durationMin: Math.max(1, Math.round(durationMin)) })

/** Gives a block more time. */
export async function extendBlock(id: string, minutes: number): Promise<Edit | undefined> {
  const b = await db.blocks.get(id)
  return b ? resizeBlock(id, b.durationMin + minutes) : undefined
}

/** Records that you began it now, so how long it really takes can be learned. */
export const startBlock = (id: string, now = Date.now()) => change(id, { actualStart: now })

/** Marks it finished now. */
export const completeBlock = (id: string, now = Date.now()) => change(id, { done: true, skipped: false, actualEnd: now })

/** Leaves it off the day without counting it as done. */
export const skipBlock = (id: string) => change(id, { skipped: true, done: false })

export async function deleteBlock(id: string): Promise<Edit | undefined> {
  const before = await db.blocks.get(id)
  if (!before) return undefined
  await db.blocks.delete(id)
  blockDeleted(before)
  return { id, undo: restore(id, before) }
}
