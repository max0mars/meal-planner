import { daysBetween } from '../lib/expiry'
import { newId } from '../lib/ids'
import { atTime } from './blocks'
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
  ...(r.important ? { important: true } : {}),
})

/** A routine with neither a time nor a part of the day waits to be picked. The others show on their days by themselves. */
export const isPlaced = (r: Routine) => !!r.time || !!r.part

export const newRoutine = (anchor: string): Routine => ({ id: newId(), title: '', durationMin: 15, kind: 'routine', anchor, active: true })
