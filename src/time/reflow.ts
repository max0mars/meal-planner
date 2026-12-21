import { db } from '../db'
import { isoDateOf } from './blocks'
import type { Edit } from './blockEdit'
import { blockChanged } from './writeBack'
import { DEFAULT_BUFFER_MIN, placeBlocks, planWindows } from './planDay'
import type { TimeBlock, WorkHours } from './types'

/** A planned task that has not started: the only kind of block "things changed" moves. */
export const isMovable = (b: TimeBlock, now: number) =>
  b.kind === 'task' && b.source === 'local' && !b.done && !b.skipped && b.actualStart == null && b.start > now

export interface Reflow {
  /** New start times for blocks that move. */
  moves: { id: string; start: number }[]
  /** Blocks that no longer fit today. Left where they are, and offered to tomorrow. */
  overflow: TimeBlock[]
}

/**
 * Re-flows what is left of the day from now: tasks you have not started are placed again in the free time ahead, in the
 * order they had. Everything else (events, meals, routines, what you are in the middle of, what you have finished) stays put.
 */
export function reflow(blocks: TimeBlock[], now: number, hours: WorkHours, bufferMin = DEFAULT_BUFFER_MIN, opts: { useWork?: boolean } = {}): Reflow {
  const movable = blocks.filter((b) => isMovable(b, now)).sort((a, b) => a.start - b.start)
  const ids = new Set(movable.map((b) => b.id))
  const fixed = blocks.filter((b) => !ids.has(b.id) && !b.done && !b.skipped)
  const windows = planWindows(isoDateOf(now), hours, { from: now, useWork: opts.useWork })
  const { placed, overflow } = placeBlocks(
    fixed,
    movable.map((b) => ({ title: b.id, durationMin: b.durationMin, kind: b.kind })),
    windows,
    bufferMin,
  )
  const byId = new Map(movable.map((b) => [b.id, b]))
  return {
    moves: placed.filter((p) => byId.get(p.title)!.start !== p.start).map((p) => ({ id: p.title, start: p.start })),
    overflow: overflow.map((o) => byId.get(o.title)!),
  }
}

/** Applies a re-flow as one change, and returns one Undo for all of it. */
export async function applyReflow(result: Reflow): Promise<Edit> {
  const before = await db.blocks.bulkGet(result.moves.map((m) => m.id))
  await db.transaction('rw', db.blocks, async () => {
    for (const m of result.moves) await db.blocks.update(m.id, { start: m.start })
  })
  for (const m of result.moves) blockChanged(m.id)
  return {
    id: 'reflow',
    undo: async () => {
      const restored = before.filter((b): b is TimeBlock => b != null)
      await db.blocks.bulkPut(restored)
      for (const b of restored) blockChanged(b.id)
    },
  }
}

