import { atTime, dayBounds, isoDateOf } from './blocks'
import type { WorkDay, WorkHours } from './types'

/** Monday to Friday, 09:00 to 17:00. */
export const DEFAULT_WORK_HOURS: WorkHours = Object.fromEntries([1, 2, 3, 4, 5].map((d) => [d, { start: '09:00', end: '17:00' }]))

/** Your work hours, or the usual ones when none are saved. */
export const resolveWorkHours = (stored?: WorkHours | null): WorkHours => stored ?? DEFAULT_WORK_HOURS

/** The work day on a date, when it is one. */
export function workDayOn(isoDate: string, hours: WorkHours = DEFAULT_WORK_HOURS): WorkDay | null {
  const [y, m, d] = isoDate.split('-').map(Number)
  return hours[new Date(y, m - 1, d).getDay()] ?? null
}

/** The span of a date that is work, as moments. */
export function workWindow(isoDate: string, hours: WorkHours = DEFAULT_WORK_HOURS): { start: number; end: number; location?: WorkDay['location'] } | null {
  const day = workDayOn(isoDate, hours)
  if (!day) return null
  const start = atTime(isoDate, day.start)
  const end = atTime(isoDate, day.end)
  return end > start ? { start, end, location: day.location } : null
}

/** True when a moment falls inside work hours. Work that ends at 17:00 is over at 17:00. */
export function isWorkTime(ms: number, hours: WorkHours = DEFAULT_WORK_HOURS): boolean {
  const w = workWindow(isoDateOf(ms), hours)
  return w != null && ms >= w.start && ms < w.end
}

/** The free spans of a date outside work, as moments. A day that is not a work day is free all day. */
export function outsideWork(isoDate: string, hours: WorkHours = DEFAULT_WORK_HOURS): { start: number; end: number }[] {
  const day = dayBounds(isoDate)
  const w = workWindow(isoDate, hours)
  if (!w) return [day]
  return [
    ...(w.start > day.start ? [{ start: day.start, end: w.start }] : []),
    ...(w.end < day.end ? [{ start: w.end, end: day.end }] : []),
  ]
}
