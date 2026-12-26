import type { TimeBlock } from './types'

export const MINUTE = 60_000

const STEP = 5 * MINUTE
/** Rounds up to the next five minutes, so plans start at 9:05 and not 9:03. */
export const ceilToStep = (ms: number) => Math.ceil(ms / STEP) * STEP

export const endOf = (b: Pick<TimeBlock, 'start' | 'durationMin'>) => b.start + b.durationMin * MINUTE

/** Earliest first; blocks that start together, the shorter first, then by id so the order is always the same. */
export function sortBlocks<T extends Pick<TimeBlock, 'start' | 'durationMin' | 'id'>>(blocks: T[]): T[] {
  return [...blocks].sort((a, b) => a.start - b.start || a.durationMin - b.durationMin || a.id.localeCompare(b.id))
}

/** Done, skipped, all-day and free-time blocks are not something to do right now. */
const live = (b: TimeBlock) => !b.done && !b.skipped && !b.allDay && (b.kind !== 'free' || b.actualStart != null)

/** True when two blocks share any time. Back to back (one ends as the next begins) is not an overlap. */
export function overlaps(a: Pick<TimeBlock, 'start' | 'durationMin'>, b: Pick<TimeBlock, 'start' | 'durationMin'>): boolean {
  return a.start < endOf(b) && b.start < endOf(a)
}

/**
 * What you are doing now: a block that has started and not ended. A block you started yourself (it has an `actualStart`)
 * that has run past its end still counts until you finish it, so nothing disappears under you. When several fit, the one
 * that began last.
 */
export function currentBlock(blocks: TimeBlock[], now: number): TimeBlock | undefined {
  const fits = blocks.filter((b) => live(b) && b.start <= now && (now < endOf(b) || (b.actualStart != null && b.kind !== 'free')))
  return sortBlocks(fits).at(-1)
}

/** The next thing to start after now, other than the one you are in. */
export function nextBlock(blocks: TimeBlock[], now: number, current?: TimeBlock): TimeBlock | undefined {
  return sortBlocks(blocks.filter((b) => live(b) && b.start > now && b.id !== current?.id))[0]
}

/** Milliseconds until the block ends. Negative once it has run over. */
export const remainingMs = (b: Pick<TimeBlock, 'start' | 'durationMin'>, now: number) => endOf(b) - now

/** Milliseconds until the block starts. Negative once it has started. */
export const startsInMs = (b: Pick<TimeBlock, 'start'>, now: number) => b.start - now

/** Local midnight at the start of a YYYY-MM-DD day, and of the day after (so a 23 or 25 hour day is measured right). */
export function dayBounds(isoDate: string): { start: number; end: number } {
  const [y, m, d] = isoDate.split('-').map(Number)
  return { start: new Date(y, m - 1, d).getTime(), end: new Date(y, m - 1, d + 1).getTime() }
}

/** The blocks that touch a day, including one that began the night before and runs into it. */
export function blocksOnDay<T extends Pick<TimeBlock, 'start' | 'durationMin'>>(blocks: T[], isoDate: string): T[] {
  const { start, end } = dayBounds(isoDate)
  return blocks.filter((b) => b.start < end && endOf(b) > start)
}

/** The local YYYY-MM-DD of a moment. */
export function isoDateOf(ms: number): string {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** A moment from a day and an HH:MM time, local. */
export function atTime(isoDate: string, hhmm: string): number {
  const [y, m, d] = isoDate.split('-').map(Number)
  const [h, min] = hhmm.split(':').map(Number)
  return new Date(y, m - 1, d, h, min).getTime()
}

/** The local HH:MM of a moment. */
export const hhmm = (ms: number) => {
  const d = new Date(ms)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}
