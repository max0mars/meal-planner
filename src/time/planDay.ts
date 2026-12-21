import { MINUTE, atTime, dayBounds, endOf, sortBlocks } from './blocks'
import type { BlockKind, TimeBlock, WorkHours } from './types'
import { outsideWork, workWindow } from './workHours'

export interface Window {
  start: number
  end: number
}

/** Something to fit into the day: it has a length but no time yet. */
export interface Flexible {
  title: string
  durationMin: number
  kind: BlockKind
  /** The routine it comes from, so it is saved with the routine's id and never twice. */
  routineId?: string
  /** The inbox item it comes from, which is marked planned once it has a place. */
  inboxId?: string
}

export interface Placement {
  /** The flexible items with a time, earliest first. They are drafts: no ids yet, nothing stored. */
  placed: (Flexible & { start: number })[]
  /** What did not fit. Offered "tomorrow" or "drop", never shown as a failure. */
  overflow: Flexible[]
}

/** Minutes of space left between one thing and the next. */
export const DEFAULT_BUFFER_MIN = 10
/** The day is planned between these times unless work hours get in the way. */
export const DAY_START = '07:00'
export const DAY_END = '22:00'
const STEP = 5 * MINUTE

/** Rounds up to the next five minutes, so plans start at 9:05 and not 9:03. */
export const ceilToStep = (ms: number) => Math.ceil(ms / STEP) * STEP

/** The free spans of a window once the fixed blocks (and a buffer around them) are taken out. */
export function freeGaps(fixed: Pick<TimeBlock, 'start' | 'durationMin'>[], windows: Window[], bufferMin: number): Window[] {
  const buffer = bufferMin * MINUTE
  const busy = fixed.map((b) => ({ start: b.start - buffer, end: endOf(b) + buffer })).sort((a, b) => a.start - b.start)
  const gaps: Window[] = []
  for (const w of windows) {
    let cursor = w.start
    for (const b of busy) {
      if (b.end <= cursor || b.start >= w.end) continue
      if (b.start > cursor) gaps.push({ start: cursor, end: b.start })
      cursor = Math.max(cursor, b.end)
    }
    if (cursor < w.end) gaps.push({ start: cursor, end: w.end })
  }
  return gaps.sort((a, b) => a.start - b.start)
}

/**
 * Fits flexible items into the free time, in the order given (so put what matters first). Each goes in the earliest gap it
 * fits, with a buffer after it. An item that fits nowhere comes back as overflow. Fixed blocks are never moved.
 */
export function placeBlocks(fixed: Pick<TimeBlock, 'start' | 'durationMin'>[], flexible: Flexible[], window: Window | Window[], bufferMin: number = DEFAULT_BUFFER_MIN): Placement {
  let gaps = freeGaps(fixed, Array.isArray(window) ? window : [window], bufferMin)
  const placed: Placement['placed'] = []
  const overflow: Flexible[] = []
  for (const item of flexible) {
    const need = item.durationMin * MINUTE
    const at = gaps.findIndex((g) => ceilToStep(g.start) + need <= g.end)
    if (at < 0) {
      overflow.push(item)
      continue
    }
    const start = ceilToStep(gaps[at].start)
    placed.push({ ...item, start })
    gaps = [...gaps.slice(0, at), { start: start + need + bufferMin * MINUTE, end: gaps[at].end }, ...gaps.slice(at + 1)].filter((g) => g.end > g.start)
  }
  return { placed: placed.sort((a, b) => a.start - b.start), overflow }
}

/**
 * Where on a date things can be planned: the day's waking hours, minus work (unless `useWork`), and never before `from`
 * (so planning today starts from now).
 */
export function planWindows(isoDate: string, hours: WorkHours, opts: { from?: number; useWork?: boolean } = {}): Window[] {
  const day = { start: Math.max(atTime(isoDate, DAY_START), dayBounds(isoDate).start), end: atTime(isoDate, DAY_END) }
  const free = opts.useWork ? [day] : clip(outsideWork(isoDate, hours), day)
  const from = opts.from != null ? ceilToStep(opts.from) : -Infinity
  return free.map((w) => ({ start: Math.max(w.start, from), end: w.end })).filter((w) => w.end > w.start)
}

function clip(windows: Window[], within: Window): Window[] {
  return windows.map((w) => ({ start: Math.max(w.start, within.start), end: Math.min(w.end, within.end) })).filter((w) => w.end > w.start)
}

/** True when a draft clashes with another block or with work hours, for a calm note in the review. */
export function clashes(draft: { start: number; durationMin: number }, others: Pick<TimeBlock, 'start' | 'durationMin' | 'title'>[]): string | undefined {
  return sortBlocks(others.map((o, i) => ({ ...o, id: String(i) }))).find((o) => draft.start < endOf(o) && o.start < endOf(draft))?.title
}

/** The span a work day takes, for showing work on the review. Null on a day off. */
export const workSpan = (isoDate: string, hours: WorkHours) => workWindow(isoDate, hours)
