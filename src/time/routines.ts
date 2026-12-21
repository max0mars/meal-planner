import { useEffect } from 'react'
import { db } from '../db'
import { daysBetween } from '../lib/expiry'
import { newId } from '../lib/ids'
import { atTime } from './blocks'
import type { Edit } from './blockEdit'
import type { Routine, TimeBlock } from './types'

const weekdayOf = (isoDate: string) => new Date(`${isoDate}T12:00:00Z`).getUTCDay()

/** True when a routine happens on a date. Days are compared as dates, not hours, so the clocks changing cannot shift a day. */
export function isDueOn(r: Routine, isoDate: string): boolean {
  if (!r.active || isoDate < r.anchor) return false
  if (r.everyNDays && r.everyNDays > 0) return daysBetween(r.anchor, isoDate) % r.everyNDays === 0
  if (r.days && r.days.length > 0) return r.days.includes(weekdayOf(isoDate))
  return true
}

/** The routines that happen on a date, those with a set time first and in time order. */
export function routinesDueOn(isoDate: string, routines: Routine[]): Routine[] {
  return routines
    .filter((r) => isDueOn(r, isoDate))
    .sort((a, b) => (a.time ?? '99:99').localeCompare(b.time ?? '99:99') || a.title.localeCompare(b.title))
}

/** One routine on one day always has the same block id, so it can be made once and only once. */
export const routineBlockId = (routineId: string, isoDate: string) => `routine:${routineId}:${isoDate}`

export const routineBlock = (r: Routine, isoDate: string, time = r.time!): TimeBlock => ({
  id: routineBlockId(r.id, isoDate),
  title: r.title,
  kind: r.kind,
  start: atTime(isoDate, time),
  durationMin: r.durationMin,
  routineId: r.id,
  source: 'local',
})

/**
 * Makes the day's blocks for routines that have a set time. Safe to run any number of times: a block that exists (even
 * one you skipped) is never made again. Routines with no set time are not made here; the plan offers them.
 */
export async function materialiseRoutines(isoDate: string): Promise<number> {
  return db.transaction('rw', db.routines, db.blocks, async () => {
    const due = routinesDueOn(isoDate, await db.routines.toArray()).filter((r) => r.time)
    let made = 0
    for (const r of due) {
      const block = routineBlock(r, isoDate)
      if (await db.blocks.get(block.id)) continue
      await db.blocks.add(block)
      made++
    }
    return made
  })
}

/** Makes the day's routine blocks once when a screen opens on that day. */
export function useMaterialiseRoutines(isoDate: string) {
  useEffect(() => {
    materialiseRoutines(isoDate).catch(() => undefined)
  }, [isoDate])
}

/** Skips a routine for one day without touching its schedule: the day's block stays, marked skipped. */
export async function skipRoutineToday(routine: Routine, isoDate: string): Promise<Edit> {
  const id = routineBlockId(routine.id, isoDate)
  const before = await db.blocks.get(id)
  if (before) await db.blocks.update(id, { skipped: true, done: false })
  else await db.blocks.add({ ...routineBlock(routine, isoDate, routine.time ?? '12:00'), skipped: true })
  return {
    id,
    undo: async () => {
      if (before) await db.blocks.put(before)
      else await db.blocks.delete(id)
    },
  }
}

export const newRoutine = (anchor: string): Routine => ({ id: newId(), title: '', durationMin: 15, kind: 'routine', anchor, active: true })
