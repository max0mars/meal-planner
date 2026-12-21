import type { Leftover, Recipe } from '../types'
import { addDays, daysBetween } from './expiry'

/** Frozen portions keep this long. */
export const FREEZER_DAYS = 60
/** A thawed portion should be eaten within this many days. */
export const THAWED_DAYS = 2
/** "Still good?" and Keep gives an out-of-date portion this many more days. */
export const KEEP_EXTRA_DAYS = 2

export type PortionStatus = 'expired' | 'last-day' | 'soon' | 'ok' | 'frozen'

export const where = (p: Pick<Leftover, 'location'>) => p.location ?? 'fridge'

/** How urgent a portion is: past its date, eat today, eat by tomorrow, fine, or safely frozen. */
export function portionStatus(p: Pick<Leftover, 'expiresOn' | 'location'>, today: string): PortionStatus {
  const days = daysBetween(today, p.expiresOn)
  if (days < 0) return 'expired'
  if (where(p) === 'freezer') return 'frozen'
  if (days === 0) return 'last-day'
  if (days === 1) return 'soon'
  return 'ok'
}

/** "Eat today", "Eat by tomorrow", "Good for 3 days", "Past its date", "In the freezer". */
export function portionWhen(p: Pick<Leftover, 'expiresOn' | 'location'>, today: string): string {
  const days = daysBetween(today, p.expiresOn)
  switch (portionStatus(p, today)) {
    case 'expired':
      return 'Past its date'
    case 'frozen':
      return 'In the freezer'
    case 'last-day':
      return 'Eat today'
    case 'soon':
      return 'Eat by tomorrow'
    default:
      return `Good for ${days} days`
  }
}

export function portionName(p: Pick<Leftover, 'name' | 'recipeId'>, recipes?: Map<number, Pick<Recipe, 'title'>>): string {
  return p.name ?? (p.recipeId != null ? recipes?.get(p.recipeId)?.title : undefined) ?? 'Cooked food'
}

/** Portions still there, fridge first (soonest eat-by first), then the freezer. Out-of-date fridge food comes first of all. */
export function eatFirst<T extends Leftover>(portions: T[]): T[] {
  return portions
    .filter((p) => p.servingsLeft > 0)
    .sort((a, b) => (where(a) === where(b) ? 0 : where(a) === 'fridge' ? -1 : 1) || a.expiresOn.localeCompare(b.expiresOn) || (a.id ?? 0) - (b.id ?? 0))
}

/** Portions you can eat now or later (in date, or frozen). */
export function readyPortions(portions: Leftover[], today: string): number {
  return portions.filter((p) => p.servingsLeft > 0 && p.expiresOn >= today).reduce((sum, p) => sum + p.servingsLeft, 0)
}

/** Roughly how many days of eating the portions cover, to the nearest half day. */
export function daysCovered(portions: Leftover[], portionsPerDay: number, today: string): number {
  const n = readyPortions(portions, today) / Math.max(1, portionsPerDay)
  return Math.floor(n * 2) / 2
}

/** "About 3 days of food ready", "Half a day of food ready", "No cooked food ready". */
export function coverageLabel(days: number): string {
  if (days <= 0) return 'No cooked food ready'
  if (days === 0.5) return 'Half a day of food ready'
  const whole = Number.isInteger(days) ? String(days) : `${Math.floor(days)}½`
  return `About ${whole} ${days <= 1 ? 'day' : 'days'} of food ready`
}

/** The changes for moving some portions to the freezer: the frozen ones as a new entry when only some go. */
export function freezeChanges(p: Leftover, count: number, today: string): { update: Partial<Leftover>; add?: Omit<Leftover, 'id'> } {
  const n = Math.min(count, p.servingsLeft)
  const frozen = { location: 'freezer' as const, expiresOn: addDays(today, FREEZER_DAYS) }
  if (n >= p.servingsLeft) return { update: frozen }
  const { id: _id, ...rest } = p
  return { update: { servingsLeft: p.servingsLeft - n }, add: { ...rest, ...frozen, servingsLeft: n } }
}

/** Moving a frozen portion to the fridge to thaw: eat it within a couple of days. */
export function thawChanges(today: string): Partial<Leftover> {
  return { location: 'fridge', expiresOn: addDays(today, THAWED_DAYS) }
}
