import 'fake-indexeddb/auto'
import { expect, it } from 'vitest'
import { db } from '../db'
import type { Ingredient } from '../types'
import { mergeFoods } from './mergeFoods'
import { seedIfEmpty } from './seed'

it('two kinds of ground beef become one, and everything that used them follows', async () => {
  await seedIfEmpty()
  const beef = (await db.ingredients.where('name').equals('Ground beef').first())!
  expect(await db.ingredients.filter((i) => i.name.startsWith('Ground beef')).count()).toBe(1)
  expect(await mergeFoods()).toBe(0)

  // a device from before: both old entries, in use
  const old = (id: string, name: string, over: Partial<Ingredient> = {}): Ingredient => ({ ...beef, id, name, ...over })
  await db.ingredients.bulkPut([old('ing:a', 'Ground beef (80/20)'), old('ing:b', 'Ground beef (93/7)', { sensitivity: 'light', lightThresholdPct: 0.1 })])
  const pantry = { ingredientId: 'ing:a', qty: 500, unit: 'g' as const, purchasedOn: '2026-12-20', expiresOn: '2026-12-28', location: 'fridge' as const }
  await db.pantryItems.put({ ...pantry, id: 'p' })
  await db.recipes.put({ id: 'r', title: 'Mine', servings: 1, servingsPerMeal: 1, steps: [], estMinutes: 1, actualMinutesHistory: [], ingredients: [{ ingredientId: 'ing:b', qty: 1, unit: 'g', anyOf: ['ing:a', 'other'] }] })
  await db.staples.bulkPut([{ ingredientId: 'ing:a', keepQty: 200, unit: 'g' }, { ingredientId: 'ing:b', keepQty: 500, unit: 'g' }])
  const item = { reasons: ['x'], useFirst: false, checked: false }
  await db.shopRuns.put({ id: 's', tier: 'mini', createdOn: '2026-12-20', status: 'active', items: [{ ...item, ingredientId: 'ing:a', grams: 100 }, { ...item, ingredientId: 'ing:b', grams: 50 }] })
  await db.mealLogs.put({ id: 'l', date: '2026-12-20', servingsEaten: 1, kcal: 0, protein: 0, usedPantry: [{ id: 'q', took: 1, before: { ...pantry, id: 'q' } }] })

  expect(await mergeFoods()).toBe(2)
  expect(await db.ingredients.filter((i) => i.name.startsWith('Ground beef')).toArray()).toMatchObject([{ id: beef.id, sensitivity: 'light', lightThresholdPct: 0.1 }])
  expect((await db.pantryItems.get('p'))!.ingredientId).toBe(beef.id)
  expect((await db.recipes.get('r'))!.ingredients[0]).toMatchObject({ ingredientId: beef.id, anyOf: [beef.id, 'other'] })
  expect(await db.staples.toArray()).toMatchObject([{ ingredientId: beef.id, keepQty: 500 }])
  expect((await db.shopRuns.get('s'))!.items).toMatchObject([{ ingredientId: beef.id, grams: 150 }])
  expect((await db.mealLogs.get('l'))!.usedPantry![0].before.ingredientId).toBe(beef.id)
  expect(await mergeFoods()).toBe(0)
})
