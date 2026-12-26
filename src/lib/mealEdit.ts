import { db } from '../db'
import type { Edit } from '../time/blockEdit'
import { MINUTE } from '../time/blocks'
import { weekdayOf } from '../time/schedule'
import type { Ingredient, MealChoice, MealPlan, MealSlot, Recipe } from '../types'
import { eatPortion, eatRecipe, logOther, undoLog } from './kitchenEdit'
import { recipeNutrition } from './nutrition'
import { where } from './portions'
import { mealId, usualId, type PlannedMeal } from './usualWeek'

/** Changes one day's copy of a meal, and leaves the usual week alone. */
async function change(date: string, slot: MealSlot, changes: Partial<MealPlan>): Promise<Edit> {
  const id = mealId(date, slot)
  const before = await db.mealPlans.get(id)
  await db.mealPlans.put({ ...before, ...changes, id, date, slot })
  return { id, undo: async () => void (before ? await db.mealPlans.put(before) : await db.mealPlans.delete(id)) }
}

/** Something different, just this once. */
export const swapMeal = (m: Pick<PlannedMeal, 'date' | 'slot'>, choice: MealChoice) => change(m.date, m.slot, { choice, status: undefined, snoozedUntil: undefined })
export const skipMeal = (m: Pick<PlannedMeal, 'date' | 'slot'>) => change(m.date, m.slot, { status: 'skipped' })
export const snoozeMeal = (m: Pick<PlannedMeal, 'date' | 'slot'>, minutes = 15, now = Date.now()) => change(m.date, m.slot, { snoozedUntil: now + minutes * MINUTE })

/** Changes the usual week, and forgets the one-off swap it came from. */
export async function changeUsual(m: Pick<PlannedMeal, 'date' | 'slot'>, choice: MealChoice): Promise<Edit> {
  const id = usualId(weekdayOf(m.date), m.slot)
  const [usual, plan] = await Promise.all([db.usualMeals.get(id), db.mealPlans.get(mealId(m.date, m.slot))])
  await db.usualMeals.put({ backups: [], ...usual, id, choice })
  if (plan?.choice) await db.mealPlans.update(plan.id, { choice: undefined })
  return {
    id,
    undo: async () => {
      if (usual) await db.usualMeals.put(usual)
      else await db.usualMeals.delete(id)
      if (plan) await db.mealPlans.put(plan)
    },
  }
}

/**
 * "Ate it": logs the meal, takes its portion or ingredients out of the kitchen, and ticks it off. A quick way of eating a
 * portion that is still frozen takes only the portion.
 */
export async function eatMeal(m: PlannedMeal, recipes: Map<string, Recipe>, byId: Map<string, Ingredient>): Promise<Edit> {
  const recipe = m.recipeId ? recipes.get(m.recipeId) : undefined
  const cooked = m.portion?.recipeId ? recipes.get(m.portion.recipeId) : undefined
  const asRemix = recipe?.role === 'remix' && (!m.portion || where(m.portion) === 'fridge')
  let logId: string | undefined
  if (m.portion && !asRemix) {
    const n = cooked ? recipeNutrition(cooked, byId) : undefined
    logId = await eatPortion(m.portion.id, { label: m.label, kcal: n?.kcalPerServing ?? 0, protein: n?.proteinPerServing ?? 0 })
  } else if (recipe) logId = await eatRecipe(recipe, byId)
  logId ??= await logOther(m.label)
  const edit = await change(m.date, m.slot, { status: 'eaten', logId })
  return {
    id: edit.id,
    undo: async () => {
      await undoLog(logId!)
      await edit.undo()
    },
  }
}

/** "I didn't eat that": takes the log back, food and all. */
export async function uneatMeal(m: PlannedMeal): Promise<Edit> {
  if (m.logId) await undoLog(m.logId)
  return change(m.date, m.slot, { status: undefined, logId: undefined })
}

/** "You keep swapping this": asked once, after three weeks running. */
export const askedAboutMeal = (meal: Pick<PlannedMeal, 'date' | 'slot'>) => db.usualMeals.update(usualId(weekdayOf(meal.date), meal.slot), { askedOn: meal.date })
