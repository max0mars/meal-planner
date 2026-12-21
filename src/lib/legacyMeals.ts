import { db } from '../db'

/**
 * An earlier version saved a meal of plain foods as a hidden recipe. Moves each one's foods onto the meals that use it,
 * and deletes the recipe. Safe to run on every start.
 */
export function moveAdhocRecipesToMeals() {
  return db.transaction('rw', db.recipes, db.mealPlan, async () => {
    const adhoc = await db.recipes.filter((r) => !!r.adhoc).toArray()
    for (const r of adhoc) {
      for (const e of await db.mealPlan.filter((x) => x.recipeId === r.id).toArray()) {
        await db.mealPlan.update(e.id!, { foods: r.ingredients, recipeId: undefined, servingsPlanned: 1 })
      }
      await db.recipes.delete(r.id!)
    }
  })
}
