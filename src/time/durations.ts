import type { TimeBlock } from './types'
import { MINUTE } from './blocks'

/** Minutes left between things until your own habit is known. */
export const DEFAULT_BUFFER_MIN = 10
/** Samples needed before the real figure replaces your own estimate. */
export const MIN_SAMPLES = 3
/** The most recent real durations that count; older ones are left out so habits can change. */
export const RECENT_SAMPLES = 10
/** An actual longer than this many times the estimate is taken as a forgotten Done tap and ignored. */
export const IMPLAUSIBLE = 3

export const normalTitle = (title: string) => title.trim().toLowerCase().replace(/\s+/g, ' ')

type Timed = Pick<TimeBlock, 'title' | 'start' | 'durationMin' | 'actualStart' | 'actualEnd' | 'done' | 'skipped' | 'source' | 'routineId'>

/** How long it really took, in minutes, or null when it cannot be trusted: not finished, skipped, no start recorded, or implausible. */
export function actualMinutes(b: Timed): number | null {
  if (!b.done || b.skipped || b.actualStart == null || b.actualEnd == null) return null
  const mins = (b.actualEnd - b.actualStart) / MINUTE
  if (mins < 1 || mins > b.durationMin * IMPLAUSIBLE) return null
  return mins
}

export const median = (xs: number[]): number => {
  const s = [...xs].sort((a, b) => a - b)
  const mid = Math.floor(s.length / 2)
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2
}

/** The real times for a title (or a routine), newest first. */
export function actualsFor(title: string, blocks: Timed[], routineId?: string): number[] {
  const key = normalTitle(title)
  return blocks
    .filter((b) => b.source === 'local' && (routineId && b.routineId ? b.routineId === routineId : normalTitle(b.title) === key))
    .sort((a, b) => b.start - a.start)
    .map(actualMinutes)
    .filter((m): m is number => m != null)
    .slice(0, RECENT_SAMPLES)
}

/** The usual real time for a title, to the nearest 5 minutes, once there are enough samples. */
export function suggestedDuration(title: string, blocks: Timed[], routineId?: string): { minutes: number; samples: number } | null {
  const actuals = actualsFor(title, blocks, routineId)
  if (actuals.length < MIN_SAMPLES) return null
  return { minutes: Math.max(5, Math.round(median(actuals) / 5) * 5), samples: actuals.length }
}

/**
 * The usual gap between finishing one thing and starting the next, learned from days where you recorded both.
 * Falls back to the default until there are enough gaps.
 */
export function transitionEstimate(blocks: Timed[], fallback = DEFAULT_BUFFER_MIN): number {
  const done = blocks
    .filter((b) => b.source === 'local' && b.done && !b.skipped && b.actualStart != null && b.actualEnd != null)
    .sort((a, b) => a.actualStart! - b.actualStart!)
  const gaps: number[] = []
  for (let i = 1; i < done.length; i++) {
    const gap = (done[i].actualStart! - done[i - 1].actualEnd!) / MINUTE
    // a gap of a minute to an hour is a switch between tasks; longer is a break in the day
    if (gap >= 1 && gap <= 60) gaps.push(gap)
  }
  if (gaps.length < 5) return fallback
  return Math.min(30, Math.max(5, Math.round(median(gaps) / 5) * 5))
}

/** Estimate versus real time per title, for the insights page. Only titles with at least one real time. */
export function insights(blocks: Timed[]): { title: string; estimateMin: number; usualMin: number; samples: number }[] {
  const titles = new Map<string, string>()
  for (const b of blocks) if (b.source === 'local' && actualMinutes(b) != null && !titles.has(normalTitle(b.title))) titles.set(normalTitle(b.title), b.title)
  return [...titles.values()]
    .map((title) => {
      const actuals = actualsFor(title, blocks)
      const latest = blocks.filter((b) => normalTitle(b.title) === normalTitle(title)).sort((a, b) => b.start - a.start)[0]
      return { title, estimateMin: latest.durationMin, usualMin: Math.round(median(actuals)), samples: actuals.length }
    })
    .sort((a, b) => b.samples - a.samples || a.title.localeCompare(b.title))
}

/** What a task took last time you planned it, or null when you never have. */
export function lastDuration(title: string, blocks: Pick<TimeBlock, 'title' | 'start' | 'durationMin' | 'source'>[]): number | null {
  const key = normalTitle(title)
  const last = blocks.filter((b) => b.source === 'local' && normalTitle(b.title) === key).sort((a, b) => b.start - a.start)[0]
  return last?.durationMin ?? null
}
