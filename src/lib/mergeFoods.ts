import { db, type MealPlannerDB } from '../db'
import type { Recipe, RecipeIngredient } from '../types'
import { strictest } from './sensitivity'

/** Foods that used to be separate entries and are one now. */
const MERGED: { into: string; from: string[] }[] = [{ into: 'Ground beef', from: ['Ground beef (80/20)', 'Ground beef (93/7)'] }]

/**
 * Points everything at the one food and removes the old entries. Your sensitivity choice is kept, the strictest if they
 * differed. Runs on every start, because another device still on an old version can bring an old entry back; once they are
 * gone it does nothing.
 */
export async function mergeFoods(database: MealPlannerDB = db): Promise<number> {
  let gone = 0
  for (const { into, from } of MERGED) {
    const old = await database.ingredients.where('name').anyOf(from).toArray()
    const target = await database.ingredients.where('name').equals(into).first()
    if (!target || old.length === 0) continue
    const ids = new Set(old.map((o) => o.id))
    const to = (id: string) => (ids.has(id) ? target.id : id)
    const line = (l: RecipeIngredient): RecipeIngredient => ({ ...l, ingredientId: to(l.ingredientId), ...(l.anyOf ? { anyOf: [...new Set(l.anyOf.map(to))] } : {}) })
    const uses = (r: Recipe) => r.ingredients.some((l) => ids.has(l.ingredientId) || l.anyOf?.some((a) => ids.has(a)))

    await database.transaction('rw', [database.ingredients, database.pantryItems, database.recipes, database.staples, database.shopRuns, database.mealLogs], async () => {
      await database.pantryItems.where('ingredientId').anyOf([...ids]).modify((p) => void (p.ingredientId = target.id))
      for (const r of await database.recipes.filter(uses).toArray()) await database.recipes.update(r.id, { ingredients: r.ingredients.map(line) })

      const staples = (await database.staples.bulkGet([target.id, ...ids])).filter((s) => s != null)
      if (staples.some((s) => ids.has(s.ingredientId))) {
        const same = staples.filter((s) => s.unit === staples[0].unit)
        await database.staples.put({ ...staples[0], ingredientId: target.id, keepQty: Math.max(...same.map((s) => s.keepQty)) })
        await database.staples.bulkDelete([...ids])
      }

      for (const run of await database.shopRuns.filter((r) => r.items.some((i) => ids.has(i.ingredientId))).toArray()) {
        const items = new Map<string, (typeof run.items)[number]>()
        for (const i of run.items) {
          const id = to(i.ingredientId)
          const have = items.get(id)
          items.set(id, have ? { ...have, grams: have.grams + i.grams, reasons: [...new Set([...have.reasons, ...i.reasons])], checked: have.checked && i.checked, useFirst: have.useFirst || i.useFirst } : { ...i, ingredientId: id })
        }
        await database.shopRuns.update(run.id, { items: [...items.values()] })
      }

      // what a meal took from the pantry is kept so Undo can put it back
      for (const log of await database.mealLogs.filter((l) => !!l.usedPantry?.some((u) => ids.has(u.before.ingredientId))).toArray()) {
        await database.mealLogs.update(log.id, { usedPantry: log.usedPantry!.map((u) => ({ ...u, before: { ...u.before, ingredientId: to(u.before.ingredientId) } })) })
      }

      const sensitivity = [target, ...old].map((f) => f.sensitivity).reduce(strictest)
      const limits = [target, ...old].map((f) => f.lightThresholdPct).filter((x) => x != null)
      await database.ingredients.update(target.id, { sensitivity, ...(limits.length ? { lightThresholdPct: Math.min(...limits) } : {}) })
      await database.ingredients.bulkDelete([...ids])
    })
    gone += old.length
  }
  return gone
}
