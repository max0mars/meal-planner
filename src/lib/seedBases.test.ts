import 'fake-indexeddb/auto'
import { beforeAll, describe, expect, it } from 'vitest'
import baseSeed from '../data/bases.seed.json'
import ingredientSeed from '../data/ingredients.seed.json'
import { db } from '../db'
import type { Ingredient } from '../types'
import { seedIfEmpty } from './seed'
import { BASES_VERSION, seedBases, type BaseSeed } from './seedBases'
import { toGrams } from './units'

const seeds = baseSeed as BaseSeed[]
const foods = new Map((ingredientSeed as Ingredient[]).map((i) => [i.name, i]))

describe('the bases, remixes and plates as shipped', () => {
  it('only use foods the app knows, in amounts that can be weighed', () => {
    for (const s of seeds) {
      for (const line of s.ingredients) {
        const food = foods.get(line.name)
        expect(food, `${s.title}: ${line.name}`).toBeTruthy()
        expect(toGrams(line.qty, line.unit, food!), `${s.title}: ${line.qty} ${line.unit} ${line.name}`).not.toBeNull()
        for (const alt of line.anyOf ?? []) expect(foods.has(alt), `${s.title}: ${alt}`).toBe(true)
      }
    }
  })

  it('give every base at least three remixes, and every remix a base', () => {
    const bases = seeds.filter((s) => s.role === 'base')
    expect(bases.length).toBeGreaterThanOrEqual(10)
    for (const b of bases) expect(seeds.filter((s) => s.baseSeedId === b.seedId).length, b.title).toBeGreaterThanOrEqual(3)
    for (const r of seeds.filter((s) => s.role === 'remix')) {
      expect(bases.some((b) => b.seedId === r.baseSeedId), r.title).toBe(true)
      expect(r.portionsUsed).toBeGreaterThan(0)
    }
    expect(seeds.filter((s) => s.role === 'plate').length).toBeGreaterThanOrEqual(8)
  })

  it('keep remixes and plates low effort, and say how long bases keep', () => {
    for (const s of seeds) {
      if (s.role === 'base') {
        expect(s.keepsDays, s.title).toBeGreaterThan(0)
        expect(typeof s.freezes, s.title).toBe('boolean')
        expect(s.servings, s.title).toBeGreaterThanOrEqual(5)
      } else {
        expect(s.estMinutes, s.title).toBeLessThanOrEqual(15)
        expect(s.servings, s.title).toBe(1)
      }
      expect(new Set(seeds.map((x) => x.seedId)).size).toBe(seeds.length)
    }
  })
})

describe('seeding them', () => {
  beforeAll(async () => {
    await seedIfEmpty()
  })

  it('adds them all once, with each remix linked to its base on this install', async () => {
    expect(await seedBases()).toBe(seeds.length)
    const recipes = await db.recipes.toArray()
    const chili = recipes.find((r) => r.seedId === 'base:big-pot-chili')!
    const mac = recipes.find((r) => r.seedId === 'remix:chili-mac')!
    expect(mac.baseRecipeId).toBe(chili.id)
    expect(chili).toMatchObject({ role: 'base', keepsDays: 4, freezes: true, effort: 2 })
    expect((await db.settings.get('settings'))!.basesVersion).toBe(BASES_VERSION)
    // running again (every start) adds nothing
    expect(await seedBases()).toBe(0)
  })

  it('never brings back one you deleted', async () => {
    const plate = (await db.recipes.filter((r) => r.seedId === 'plate:yogurt-bowl').first())!
    await db.recipes.delete(plate.id!)
    await db.settings.update('settings', { basesVersion: 0 })
    expect(await seedBases()).toBe(0)
    expect(await db.recipes.filter((r) => r.seedId === 'plate:yogurt-bowl').count()).toBe(0)
  })
})
