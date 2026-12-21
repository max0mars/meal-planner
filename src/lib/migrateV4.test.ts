import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import { MealPlannerDB } from '../db'
import { addDays } from './expiry'
import { todayIso } from './pantry'

const TODAY = todayIso()

/** The database as version 3 left it. */
function version3(name: string) {
  const old = new Dexie(name)
  old.version(1).stores({
    ingredients: '++id, name, *aliases, category, sensitivity',
    pantryItems: '++id, ingredientId, expiresOn',
    recipes: '++id, title',
    mealPlan: '++id, date, recipeId',
    leftovers: '++id, recipeId, expiresOn',
    mealLogs: '++id, date',
    settings: 'id',
  })
  old.version(2).stores({ ingredients: '++id, name, *aliases, category, sensitivity, *tags', tagSensitivities: 'tag' })
  old.version(3).stores({ ingredients: '++id, name, *aliases, category, sensitivity, *tags, barcode', trips: '++id, date' })
  return old
}

describe('upgrading from the day-and-slot plan', () => {
  it('turns planned cooks into batches, cooked food still to eat into portions, and meals made into the log', async () => {
    const name = 'migrate-test'
    const old = version3(name)
    await old.open()
    const rice = await old.table('ingredients').add({ name: 'White rice', aliases: [], category: 'grains', tags: [], shelfLifeDays: {}, kcalPer100g: 360, proteinPer100g: 7, sensitivity: 'safe' })
    const recipe = { servings: 4, servingsPerMeal: 1, ingredients: [{ ingredientId: rice, qty: 400, unit: 'g' }], steps: [], estMinutes: 30, actualMinutesHistory: [] }
    const stew = await old.table('recipes').add({ ...recipe, title: 'Stew' })
    const curry = await old.table('recipes').add({ ...recipe, title: 'Curry' })
    await old.table('settings').put({ id: 1, leftoverShelfLifeDays: 4 })
    await old.table('mealPlan').bulkAdd([
      // stew: cooked yesterday, eaten once, with two leftover meals still to come
      { date: addDays(TODAY, -1), slot: 'dinner', recipeId: stew, servingsPlanned: 1, status: 'cooked' },
      { date: TODAY, slot: 'lunch', recipeId: stew, servingsPlanned: 1, status: 'planned' },
      { date: addDays(TODAY, 1), slot: 'lunch', recipeId: stew, servingsPlanned: 1, status: 'planned' },
      // curry: to cook in two days, eaten over two days
      { date: addDays(TODAY, 2), slot: 'dinner', recipeId: curry, servingsPlanned: 1, status: 'planned' },
      { date: addDays(TODAY, 3), slot: 'lunch', recipeId: curry, servingsPlanned: 1, status: 'planned' },
      // a past cook never marked made is just history
      { date: addDays(TODAY, -10), slot: 'dinner', recipeId: curry, servingsPlanned: 1, status: 'planned' },
    ])
    old.close()

    const db = new MealPlannerDB(name)
    await db.open()
    const batches = await db.batches.toArray()
    expect(batches).toHaveLength(1)
    expect(batches[0]).toMatchObject({ recipeId: curry, portions: 2, coastDays: 2, plannedFor: addDays(TODAY, 2), status: 'planned' })
    const portions = await db.leftovers.toArray()
    expect(portions).toHaveLength(1)
    expect(portions[0]).toMatchObject({ recipeId: stew, name: 'Stew', servingsLeft: 2, location: 'fridge', expiresOn: addDays(TODAY, 3) })
    const logs = await db.mealLogs.toArray()
    expect(logs).toHaveLength(1)
    expect(logs[0]).toMatchObject({ kind: 'recipe', label: 'Stew', date: addDays(TODAY, -1) })
    expect(logs[0].kcal).toBeCloseTo(360)
    // the old plan is kept as it was
    expect(await db.mealPlan.count()).toBe(6)
    db.close()
  })

  it('leaves a new install alone', async () => {
    const db = new MealPlannerDB('fresh-test')
    await db.open()
    expect(await db.batches.count()).toBe(0)
    db.close()
  })
})
