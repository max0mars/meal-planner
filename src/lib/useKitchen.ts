import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import type { Batch, Recipe } from '../types'
import { activeBatch } from './batch'
import { addDays } from './expiry'
import { resolveMeals, weekSessions } from './usualWeek'
import { todayIso } from './pantry'
import { pantryMatch } from './pantryMatch'
import type { RestockInput } from './restock'
import { useRecipeRows } from './useRecipeRows'

export type Eatable = Recipe & { id: string }

/**
 * Everything the four main screens need, live: recipes with their checks, cooked portions, the pantry, batches,
 * always-keep foods, the shopping run, and what you have eaten. Null until loaded.
 */
export function useKitchen() {
  const kitchen = useRecipeRows()
  const portions = useLiveQuery(() => db.leftovers.toArray(), [])
  const pantry = useLiveQuery(() => db.pantryItems.toArray(), [])
  const batches = useLiveQuery(() => db.batches.toArray(), [])
  const staples = useLiveQuery(() => db.staples.toArray(), [])
  const run = useLiveQuery(async () => (await db.shopRuns.where('status').equals('active').last()) ?? null, [])
  const usual = useLiveQuery(() => db.usualMeals.toArray(), [])
  const mealPlans = useLiveQuery(() => db.mealPlans.toArray(), [])
  const logs = useLiveQuery(() => db.mealLogs.orderBy('date').reverse().limit(200).toArray(), [])

  return useMemo(() => {
    if (!kitchen || !portions || !pantry || !batches || !staples || run === undefined || !logs || !usual || !mealPlans) return null
    const today = todayIso()
    // what may be suggested: nothing you avoid, nothing you said you dislike, as you would make it
    const eatable: Eatable[] = kitchen.rows.filter((r) => r.safety.status !== 'excluded' && r.recipe.rating !== 'dislike').map((r) => r.recipe)
    const resolved = new Map<string, Recipe>(kitchen.rows.map((r) => [r.recipe.id, r.recipe]))
    const remixesOf = (baseId: string) => eatable.filter((r) => r.role === 'remix' && r.baseRecipeId === baseId)
    return {
      ...kitchen,
      settings: kitchen.data.settings,
      byId: kitchen.data.byId,
      today,
      portions,
      pantry,
      /** Pantry food still in date. */
      freshPantry: pantry.filter((p) => p.expiresOn >= today),
      batches,
      batch: activeBatch(batches),
      staples,
      run,
      logs,
      usual,
      mealPlans,
      eatable,
      resolved,
      remixesOf,
    }
  }, [kitchen, portions, pantry, batches, staples, run, logs, usual, mealPlans])
}

export type KitchenState = NonNullable<ReturnType<typeof useKitchen>>

/**
 * What the restock lists are worked out from. Plates are offered by what you like and how much of them you have; the
 * batch is the planned one unless another is given.
 */
export function restockInput(k: KitchenState, batch: Omit<Batch, 'id'> | undefined = k.batch): RestockInput {
  const input = { portions: k.portions, recipes: k.eatable, pantry: k.freshPantry, byId: k.byId, today: k.today }
  const plates = k.eatable
    .filter((r) => r.role === 'plate')
    .map((r) => ({ r, m: pantryMatch(r, input.pantry, k.byId, k.today, k.today) }))
    .sort((a, b) => (b.r.rating === 'like' ? 1 : 0) - (a.r.rating === 'like' ? 1 : 0) || b.m.have / Math.max(1, b.m.total) - a.m.have / Math.max(1, a.m.total) || a.r.title.localeCompare(b.r.title))
    .map((x) => x.r)
  const ctx = { today: k.today, usual: k.usual, plans: k.mealPlans, portions: k.portions, batches: k.batches, recipes: k.resolved, logs: k.logs, weekly: k.settings.weeklyBatch, mealTimes: k.settings.mealTimes, dayHours: k.settings.dayHours }
  const week = k.usual.length > 0 ? weekSessions(resolveMeals(Array.from({ length: 7 }, (_, i) => addDays(k.today, i)), ctx), ctx) : undefined
  return {
    week,
    today: k.today,
    byId: k.byId,
    recipes: k.resolved,
    pantry: k.freshPantry,
    staples: k.staples,
    portions: k.portions,
    portionsPerDay: k.settings.portionsPerDay,
    batch,
    plates,
    remixes: k.eatable.filter((r) => r.role === 'remix'),
  }
}
