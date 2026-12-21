import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { db } from '../db'
import { moveAdhocRecipesToMeals } from './legacyMeals'

describe('meals an earlier version saved as hidden recipes', () => {
  const egg = { ingredientId: 1, qty: 3, unit: 'piece' as const }
  const apple = { ingredientId: 2, qty: 1, unit: 'piece' as const }

  it('are moved onto their meal, and the recipe deleted', async () => {
    const hidden = (await db.recipes.add({
      title: 'Eggs and Apple', servings: 1, servingsPerMeal: 1, ingredients: [egg, apple], steps: [], estMinutes: 0, actualMinutesHistory: [], adhoc: true,
    })) as number
    const real = (await db.recipes.add({ title: 'Stew', servings: 4, servingsPerMeal: 1, ingredients: [egg], steps: ['Cook.'], estMinutes: 30, actualMinutesHistory: [] })) as number
    await db.mealPlan.bulkAdd([
      { date: '2026-11-25', slot: 'lunch', recipeId: hidden, servingsPlanned: 1, status: 'planned' },
      { date: '2026-11-25', slot: 'dinner', recipeId: real, servingsPlanned: 1, status: 'planned' },
    ])
    await moveAdhocRecipesToMeals()
    const meals = await db.mealPlan.toArray()
    const lunch = meals.find((m) => m.slot === 'lunch')!
    expect(lunch.foods).toEqual([egg, apple])
    expect(lunch.recipeId).toBeUndefined()
    expect(meals.find((m) => m.slot === 'dinner')!.recipeId).toBe(real) // a real recipe is left alone
    expect(await db.recipes.get(hidden)).toBeUndefined()
    await moveAdhocRecipesToMeals() // nothing left to do
    expect(await db.recipes.count()).toBe(1)
  })
})
