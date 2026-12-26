import { addDays } from '../lib/expiry'
import { MINUTE, atTime, ceilToStep, endOf, isoDateOf } from './blocks'
import { DAY_PARTS, type DayHours, type DayPart, type TimeBlock } from './types'

export const DEFAULT_DAY_HOURS: DayHours = { morning: '07:00', afternoon: '12:00', evening: '17:00', night: '21:00', end: '23:00' }
export const PART_LABEL: Record<DayPart, string> = { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', night: 'Night' }

/** A task you have not started slides on in steps of this size, so it does not jump every minute. */
const HOLD = 15 * MINUTE

export interface Span {
  start: number
  end: number
}

/** When a part of a day begins and ends. */
export function partWindow(date: string, part: DayPart, hours: DayHours = DEFAULT_DAY_HOURS): Span {
  const next = DAY_PARTS[DAY_PARTS.indexOf(part) + 1] as DayPart | undefined
  return { start: atTime(date, hours[part]), end: atTime(date, next ? hours[next] : hours.end) }
}

/** The part of the day a moment falls in. Before the morning counts as morning, and after the end as night. */
export function partOf(ms: number, hours: DayHours = DEFAULT_DAY_HOURS): DayPart {
  const date = isoDateOf(ms)
  return [...DAY_PARTS].reverse().find((p) => ms >= atTime(date, hours[p])) ?? 'morning'
}

/** The Monday of a date's week. */
export function weekStart(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  return addDays(date, -((new Date(y, m - 1, d).getDay() + 6) % 7))
}
export const weekDates = (monday: string) => Array.from({ length: 7 }, (_, i) => addDays(monday, i))
export const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay()

/** Something that needs a time: everything about its block except when it starts. */
export type Unplaced = Omit<TimeBlock, 'start'> & { order: number }

export interface Schedule {
  placed: TimeBlock[]
  /** No room left in the day. */
  overflow: Unplaced[]
}

/**
 * Gives every loose thing on a day a time. Fixed blocks never move. Each thing goes in the first gap of its own part of the
 * day, in line order; one whose part is full or over goes to the next gap after it. Nothing is placed in the past, so what
 * you have not started slides later. The answer depends only on its input, so every screen works out the same times.
 */
export function schedule(input: { date: string; now: number; fixed: TimeBlock[]; items: Unplaced[]; hours?: DayHours; bufferMin?: number }): Schedule {
  const { date, now, fixed, items } = input
  const hours = input.hours ?? DEFAULT_DAY_HOURS
  const buffer = (input.bufferMin ?? 10) * MINUTE
  const dayEnd = atTime(date, hours.end)
  const today = isoDateOf(now)
  const from = date === today ? Math.max(atTime(date, hours.morning), Math.floor(now / HOLD) * HOLD) : atTime(date, hours.morning)

  const busy: Span[] = []
  const work: Span[] = []
  for (const b of fixed) {
    if (b.skipped || b.allDay || (b.kind === 'free' && b.actualStart == null)) continue
    if (b.source === 'work') work.push({ start: b.start, end: endOf(b) })
    else if (b.done) busy.push({ start: b.actualStart ?? b.start, end: Math.min(b.actualEnd ?? endOf(b), now) + buffer })
    else busy.push({ start: b.start - buffer, end: (b.actualStart != null ? Math.max(endOf(b), b.kind === 'free' ? 0 : now) : endOf(b)) + buffer })
  }

  /** The first start from `lo` (and before `hi`) with room for `need`. */
  const find = (need: number, lo: number, hi: number, okAtWork?: boolean): number | null => {
    const taken = [...busy, ...(okAtWork ? [] : work)].sort((a, b) => a.start - b.start)
    let at = ceilToStep(Math.max(lo, from))
    for (const t of taken) {
      if (t.end <= at) continue
      if (at + need <= t.start) break
      at = ceilToStep(t.end)
    }
    return at < hi && at + need <= dayEnd ? at : null
  }

  const placed: TimeBlock[] = []
  const overflow: Unplaced[] = []
  const put = (item: Unplaced, start: number, spilled: boolean) => {
    const { order: _order, ...block } = item
    placed.push({ ...block, start, auto: true, loose: true, ...(spilled ? { spilled } : {}) })
    busy.push({ start: start - buffer, end: start + item.durationMin * MINUTE + buffer })
  }
  const inLine = [...items].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id))
  const later: Unplaced[] = []
  for (const item of inLine) {
    const w = item.part && partWindow(date, item.part, hours)
    const at = w ? find(item.durationMin * MINUTE, w.start, w.end, item.okAtWork) : null
    if (at != null) put(item, at, false)
    else later.push(item)
  }
  const rank = (i: Unplaced) => (i.part ? DAY_PARTS.indexOf(i.part) : DAY_PARTS.length)
  for (const item of later.sort((a, b) => rank(a) - rank(b))) {
    const at = find(item.durationMin * MINUTE, item.part ? partWindow(date, item.part, hours).start : 0, dayEnd, item.okAtWork)
    if (at != null) put(item, at, !!item.part)
    else overflow.push(item)
  }
  return { placed: placed.sort((a, b) => a.start - b.start), overflow }
}
