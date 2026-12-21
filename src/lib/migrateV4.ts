import type { Transaction } from 'dexie'
import type { Batch, Ingredient, Leftover, MealLog, MealPlanEntry, Recipe, Settings } from '../types'
import { addDays } from './expiry'
import { recipeNutrition } from './nutrition'
import { todayIso } from './pantry'
import { cookSessions, foodsAsRecipe } from './plan'

/**
 * Carries a meal plan from the old day-and-slot model into eat-when-you-can:
 *  - a cook planned for today or later becomes a planned batch, for the day it was planned;
 *  - a cook you made, whose leftover meals are today or later, becomes fridge portions (if still in date);
 *  - every meal you marked made becomes a log entry, so your history is kept.
 * The plan itself is left as it was, so an older backup made from this data still restores.
 */
export async function migrateToV4(tx: Pick<Transaction, 'table'>, today: string = todayIso()): Promise<void> {
  const entries = (await tx.table('mealPlan').toArray()) as MealPlanEntry[]
  if (entries.length === 0) return
  const settings = (await tx.table('settings').get(1)) as Settings | undefined
  const keeps = settings?.leftoverShelfLifeDays ?? 4
  const recipes = new Map(((await tx.table('recipes').toArray()) as Recipe[]).map((r) => [r.id!, r]))
  const byId = new Map(((await tx.table('ingredients').toArray()) as Ingredient[]).map((i) => [i.id!, i]))

  const batches: Batch[] = []
  const portions: Leftover[] = []
  const logs: MealLog[] = []
  const log = (e: MealPlanEntry, fields: Partial<MealLog>) =>
    logs.push({ date: e.date, at: `${e.date}T12:00:00`, servingsEaten: e.servingsPlanned, kcal: 0, protein: 0, ...fields })

  for (const s of cookSessions(entries, keeps)) {
    if (s.foods) {
      const e = s.entries[0]
      if (e.status !== 'cooked') continue
      const n = recipeNutrition(foodsAsRecipe(s.foods), byId)
      log(e, { kind: 'foods', label: 'Some foods', servingsEaten: 1, kcal: n.totalKcal, protein: n.totalProtein })
      continue
    }
    const recipe = recipes.get(s.recipeId)
    if (!recipe) continue
    const n = recipeNutrition(recipe, byId)
    if (s.done) {
      for (const e of s.entries) {
        if (e.status !== 'cooked') continue
        log(e, { kind: 'recipe', label: recipe.title, recipeId: recipe.id, kcal: n.kcalPerServing * e.servingsPlanned, protein: n.proteinPerServing * e.servingsPlanned })
      }
      const left = s.entries.filter((e) => e.status === 'planned' && e.date >= today).reduce((sum, e) => sum + e.servingsPlanned, 0)
      const expiresOn = addDays(s.cookOn, keeps)
      if (left > 0 && expiresOn >= today) {
        portions.push({ recipeId: recipe.id, name: recipe.title, servingsLeft: left, portionsTotal: s.servings, cookedOn: s.cookOn, expiresOn, location: 'fridge' })
      }
    } else if (s.cookOn >= today) {
      batches.push({
        recipeId: recipe.id!,
        portions: Math.max(1, Math.round(s.servings)),
        coastDays: new Set(s.entries.map((e) => e.date)).size,
        plannedFor: s.cookOn,
        status: 'planned',
        remixPlan: [],
        createdOn: today,
      })
    }
  }
  if (batches.length > 0) await tx.table('batches').bulkAdd(batches)
  if (portions.length > 0) await tx.table('leftovers').bulkAdd(portions)
  if (logs.length > 0) await tx.table('mealLogs').bulkAdd(logs)
}
