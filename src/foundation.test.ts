import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { DEFAULT_SETTINGS, MealPlannerDB, withDefaults } from './db'

describe('settings with newer fields', () => {
  it('fills in meal times, quick minutes and the familiar-meals switch for settings saved by an older version', () => {
    const old = { id: 'settings' as const, kcalTarget: 3500, proteinTarget: 170, defaultLightThresholdPct: 0.1, combinedLightCapPct: 0.2, leftoverShelfLifeDays: 3 }
    const s = withDefaults(old)
    expect(s).toMatchObject({ kcalTarget: 3500, quickMinutes: 30, preferFamiliar: true })
    expect(s.mealTimes).toEqual({ breakfast: '08:00', lunch: '12:30', dinner: '18:30', snack: '15:30' })
  })

  it('keeps the meal times you set and fills in only the ones you did not', () => {
    const s = withDefaults({ ...DEFAULT_SETTINGS, mealTimes: { lunch: '13:15', dinner: '19:00' } as never })
    expect(s.mealTimes!.lunch).toBe('13:15')
    expect(s.mealTimes!.dinner).toBe('19:00')
    expect(s.mealTimes!.breakfast).toBe('08:00')
  })

  it('gives defaults when nothing is saved yet', () => {
    expect(withDefaults(null)).toEqual({ ...DEFAULT_SETTINGS, mealTimes: DEFAULT_SETTINGS.mealTimes })
    expect(withDefaults(undefined).planSlots).toEqual(['lunch', 'dinner'])
  })
})

describe('database', () => {
  it('finds a food by its barcode', async () => {
    const db = new MealPlannerDB('foundation-barcode')
    await db.ingredients.add({
      name: 'Crunchy Oat Granola', aliases: [], category: 'grains', tags: ['oats'], shelfLifeDays: { pantry: 300 },
      kcalPer100g: 450, proteinPer100g: 9, sensitivity: 'safe', custom: true, barcode: '5000112637922',
    })
    const found = await db.ingredients.where('barcode').equals('5000112637922').first()
    expect(found?.name).toBe('Crunchy Oat Granola')
    expect(await db.ingredients.where('barcode').equals('0000000000000').first()).toBeUndefined()
  })

  it('gives a row with no id a string id and an updatedAt, and stamps changes', async () => {
    const db = new MealPlannerDB('foundation-ids')
    const id = await db.recipes.add({ title: 'Keeper', servings: 2, servingsPerMeal: 1, ingredients: [], steps: [], estMinutes: 10, actualMinutesHistory: [] } as never)
    expect(typeof id).toBe('string')
    const first = (await db.recipes.get(id))!
    expect(first.id).toBe(id)
    expect(first.updatedAt).toBeGreaterThan(0)
    await new Promise((r) => setTimeout(r, 5))
    await db.recipes.update(id, { title: 'Kept' })
    expect((await db.recipes.get(id))!.updatedAt!).toBeGreaterThan(first.updatedAt!)
  })

  it('keeps an id you give it', async () => {
    const db = new MealPlannerDB('foundation-given-id')
    await db.recipes.add({ id: 'mine', title: 'Mine', servings: 2, servingsPerMeal: 1, ingredients: [], steps: [], estMinutes: 10, actualMinutesHistory: [] })
    expect((await db.recipes.toArray()).map((r) => r.id)).toEqual(['mine'])
  })
})

describe('recipe descriptions', () => {
  it('every starter recipe has one plain sentence and a cuisine', async () => {
    const { default: seed } = await import('./data/recipes.seed.json')
    for (const r of seed as { title: string; description?: string; cuisine?: string }[]) {
      expect(r.description, r.title).toBeTruthy()
      expect(r.description!.length, r.title).toBeGreaterThan(20)
      expect(r.description!.length, r.title).toBeLessThanOrEqual(140)
      expect(r.description, r.title).toMatch(/[.]$/)
      expect(r.description!.slice(0, -1), r.title).not.toMatch(/\. /) // one sentence
      expect(r.cuisine, r.title).toBeTruthy()
    }
  })
})
