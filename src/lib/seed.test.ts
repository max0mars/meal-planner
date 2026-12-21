import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { MealPlannerDB } from '../db'
import { TAGS } from '../data/tags'
import { seedIfEmpty } from './seed'

describe('seedIfEmpty', () => {
  it('gives every food a stable string id, the same on every device', async () => {
    const a = new MealPlannerDB('seed-ids-a')
    const b = new MealPlannerDB('seed-ids-b')
    await seedIfEmpty(a)
    await seedIfEmpty(b)
    const idsA = (await a.ingredients.toArray()).map((i) => i.id).sort()
    expect(idsA.every((id) => typeof id === 'string' && id.startsWith('ing:'))).toBe(true)
    expect(new Set(idsA).size).toBe(idsA.length)
    expect((await b.ingredients.toArray()).map((i) => i.id).sort()).toEqual(idsA)
  })

  it('seeding the same data twice, as a second device would, makes no duplicates', async () => {
    const database = new MealPlannerDB('seed-twice')
    await seedIfEmpty(database)
    const { seedBaselineRecipes } = await import('./seedRecipes')
    const { seedBases } = await import('./seedBases')
    await seedBaselineRecipes(database)
    await seedBases(database)
    const counts = [await database.ingredients.count(), await database.recipes.count()]
    // another device that has already synced these rows starts its own seeding: versions are not synced back yet
    await database.settings.update('settings', { baselineRecipesVersion: 0, basesVersion: 0, baselineSeedIds: [], baseSeedIds: [] })
    await seedIfEmpty(database)
    await seedBaselineRecipes(database)
    await seedBases(database)
    expect([await database.ingredients.count(), await database.recipes.count()]).toEqual(counts)
  })

  it('loads the curated ingredients and default settings once', async () => {
    const database = new MealPlannerDB('seed-test')
    await seedIfEmpty(database)
    const count = await database.ingredients.count()
    expect(count).toBeGreaterThan(100)
    expect((await database.settings.get('settings'))?.proteinTarget).toBeGreaterThan(0)

    await seedIfEmpty(database) // idempotent
    expect(await database.ingredients.count()).toBe(count)

    const eggs = await database.ingredients.where('name').equals('Eggs').first()
    expect(eggs?.proteinPer100g).toBeGreaterThan(10)
    expect(eggs?.sensitivity).toBe('safe')
    expect(eggs?.tags).toContain('egg')
  })

  it('adds newly released ingredients without overwriting your labels', async () => {
    const database = new MealPlannerDB('seed-test-merge')
    await seedIfEmpty(database)
    const total = await database.ingredients.count()

    // simulate an older install: user labelled Eggs, and Raspberries did not exist yet
    const eggs = (await database.ingredients.where('name').equals('Eggs').first())!
    await database.ingredients.update(eggs.id!, { sensitivity: 'major' })
    await database.ingredients.where('name').equals('Raspberries').delete()
    expect(await database.ingredients.count()).toBe(total - 1)

    await seedIfEmpty(database)
    expect(await database.ingredients.count()).toBe(total)
    expect((await database.ingredients.where('name').equals('Eggs').first())?.sensitivity).toBe('major')
    expect(await database.ingredients.where('name').equals('Raspberries').count()).toBe(1)
  })

  it('has one entry per concept (a single plain "Whole milk", not dozens of milks)', async () => {
    const database = new MealPlannerDB('seed-test-2')
    await seedIfEmpty(database)
    const milks = await database.ingredients.filter((i) => /\bmilk\b/i.test(i.name)).toArray()
    expect(milks.length).toBeLessThan(10)
  })

  it('only uses known tags, and gluten/dairy/lactose/oats tags are populated', async () => {
    const database = new MealPlannerDB('seed-test-3')
    await seedIfEmpty(database)
    const known = new Set(TAGS.map((t) => t.id))
    const all = await database.ingredients.toArray()
    for (const i of all) for (const t of i.tags) expect(known.has(t), `${i.name} has unknown tag ${t}`).toBe(true)
    for (const tag of ['gluten', 'dairy', 'lactose', 'oats']) {
      expect(await database.ingredients.where('tags').equals(tag).count(), tag).toBeGreaterThan(0)
    }
  })
})
