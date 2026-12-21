import type { Batch, Recipe } from '../types'
import { addDays } from './expiry'
import type { CookSession } from './plan'

/** "Low effort", "Some effort", "A proper cook". */
export const EFFORT_LABEL: Record<1 | 2 | 3, string> = { 1: 'Low effort', 2: 'Some effort', 3: 'A proper cook' }

/** A batch is never smaller than this: below it, it is just a meal. */
export const MIN_BATCH = 2
/** Cooked food keeps this long when a recipe does not say. */
export const DEFAULT_KEEPS_DAYS = 4

/** Portions to cook to cover `days` of eating, less the portions you already have. Never fewer than two. */
export function portionsToCook(days: number, portionsPerDay: number, ready: number): number {
  return Math.max(MIN_BATCH, Math.round(days * portionsPerDay - ready))
}

export interface Split {
  fridge: number
  freezer: number
  /** Portions that will not be eaten while they keep and cannot be frozen: worth cooking less. */
  tooMany: number
}

/**
 * Where the portions go: what you will eat while it keeps stays in the fridge, the rest goes in the freezer (if the recipe
 * freezes). `ready` is the portions you already have, which get eaten first.
 */
export function splitPortions(portions: number, recipe: Pick<Recipe, 'keepsDays' | 'freezes'>, portionsPerDay: number, ready = 0): Split {
  const keeps = recipe.keepsDays ?? DEFAULT_KEEPS_DAYS
  const eatenInTime = Math.max(0, keeps * portionsPerDay - ready)
  const fridge = Math.min(portions, eatenInTime)
  const rest = portions - fridge
  return recipe.freezes ? { fridge, freezer: rest, tooMany: 0 } : { fridge: portions, freezer: 0, tooMany: rest }
}

/** "Makes 6 portions", "Makes 6 portions: 2 go in the freezer". */
export function splitLabel(portions: number, split: Split): string {
  const base = `Makes ${portions} ${portions === 1 ? 'portion' : 'portions'}`
  if (split.freezer > 0) return `${base}: ${split.freezer} ${split.freezer === 1 ? 'goes' : 'go'} in the freezer`
  if (split.tooMany > 0) return `${base}. That is more than you will eat before it goes off, so you could make less.`
  return base
}

/**
 * Remixes for the days after the first, quickest first, cycled so no remix repeats until each has had a turn.
 * Day 1 is the base as it is, so the plan has `days - 1` entries.
 */
export function remixPlan(remixes: Pick<Recipe, 'id' | 'estMinutes' | 'title'>[], days: number): number[] {
  const order = [...remixes].sort((a, b) => a.estMinutes - b.estMinutes || a.title.localeCompare(b.title))
  if (order.length === 0) return []
  return Array.from({ length: Math.max(0, days - 1) }, (_, i) => order[i % order.length].id!)
}

/** The next remix in the list after `current`, for swapping one day's remix with a tap. */
export function nextRemix(remixIds: number[], current: number): number {
  if (remixIds.length === 0) return current
  const i = remixIds.indexOf(current)
  return remixIds[(i + 1) % remixIds.length]
}

/**
 * The batch as cooking sessions, so the shopping list can add it up: the base scaled to its portions, cooked on its day
 * (or today, for "whenever"), and the extras each remix needs on the days after.
 */
export function batchSessions(batch: Pick<Batch, 'recipeId' | 'portions' | 'plannedFor' | 'remixPlan'>, today: string): CookSession[] {
  const day = batch.plannedFor && batch.plannedFor > today ? batch.plannedFor : today
  const sessions: CookSession[] = [{ recipeId: batch.recipeId, cookOn: day, servings: batch.portions, entries: [] }]
  batch.remixPlan.forEach((id, i) => sessions.push({ recipeId: id, cookOn: addDays(day, i + 1), servings: 1, entries: [] }))
  return sessions
}

/** The batch you are working towards: the planned one with the soonest day ("whenever" last), oldest first. */
export function activeBatch<T extends Batch>(batches: T[]): T | undefined {
  return batches
    .filter((b) => b.status === 'planned')
    .sort((a, b) => (a.plannedFor ?? '9999').localeCompare(b.plannedFor ?? '9999') || (a.id ?? 0) - (b.id ?? 0))[0]
}

/** A planned batch whose day has gone by without it being cooked. */
export function isWaiting(batch: Pick<Batch, 'status' | 'plannedFor'>, today: string): boolean {
  return batch.status === 'planned' && !!batch.plannedFor && batch.plannedFor < today
}
