import 'fake-indexeddb/auto'
import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '../db'
import type { Batch, Ingredient, Leftover, PantryItem, Recipe, Staple } from '../types'
import { addDays } from './expiry'
import { buildRestock, isPerishable, recommendTier, type RestockInput } from './restock'
import { seedIfEmpty } from './seed'
import { seedBases } from './seedBases'

const TODAY = '2026-12-20'
let byId: Map<string, Ingredient>
let recipes: Map<string, Recipe>
const food = (name: string) => [...byId.values()].find((i) => i.name === name)!
const recipe = (seedId: string) => [...recipes.values()].find((r) => r.seedId === seedId)!
let stockSeq = 0
const stock = (name: string, qty: number, unit: PantryItem['unit'] = 'g', expiresOn = addDays(TODAY, 30)): PantryItem => ({
  id: String(++stockSeq),
  ingredientId: food(name).id!,
  qty,
  unit,
  purchasedOn: TODAY,
  expiresOn,
  location: 'fridge',
})

beforeAll(async () => {
  await seedIfEmpty()
  await seedBases()
  byId = new Map((await db.ingredients.toArray()).map((i) => [i.id!, i]))
  recipes = new Map((await db.recipes.toArray()).map((r) => [r.id!, r]))
})

const input = (over: Partial<RestockInput> = {}): RestockInput => ({
  today: TODAY,
  byId,
  recipes,
  pantry: [],
  staples: [],
  portions: [],
  portionsPerDay: 2,
  plates: [],
  remixes: [],
  ...over,
})
const item = (list: ReturnType<typeof buildRestock>, name: string) => list.items.find((i) => i.ingredientId === food(name).id)

describe('use-first food', () => {
  it('is food that keeps five days or less where it is stored', () => {
    expect(isPerishable(food('Ground beef (80/20)'))).toBe(true)
    expect(isPerishable(food('Spinach'))).toBe(true)
    expect(isPerishable(food('White rice'))).toBe(false)
    expect(isPerishable(food('Eggs'))).toBe(false)
  })
})

describe('zero-prep essentials', () => {
  it('tops up always-keep foods that are running low, and leaves stocked ones off', () => {
    const staples: Staple[] = [
      { ingredientId: food('Eggs').id!, keepQty: 12, unit: 'piece' },
      { ingredientId: food('Greek yogurt (nonfat)').id!, keepQty: 500, unit: 'g' },
      { ingredientId: food('Rolled oats').id!, keepQty: 500, unit: 'g' },
    ]
    const list = buildRestock('essentials', input({ staples, pantry: [stock('Eggs', 2, 'piece'), stock('Rolled oats', 400)] }))
    expect(item(list, 'Eggs')).toMatchObject({ grams: 500, allPieces: true, reasons: ['Keep stocked'], useFirst: false, checked: false })
    expect(item(list, 'Greek yogurt (nonfat)')).toMatchObject({ grams: 500 })
    expect(item(list, 'Rolled oats')).toBeUndefined()
    expect(list.covers).toBe('Grab-and-eat basics')
  })

  it('does not count food that will be past its date', () => {
    const staples: Staple[] = [{ ingredientId: food('Whole milk').id!, keepQty: 1000, unit: 'ml' }]
    const list = buildRestock('essentials', input({ staples, pantry: [stock('Whole milk', 1000, 'ml', addDays(TODAY, -1))] }))
    expect(item(list, 'Whole milk')).toBeTruthy()
  })
})

describe('batch cook run', () => {
  const chiliBatch = (): Batch => {
    const chili = recipe('base:big-pot-chili')
    return { id: '1', recipeId: chili.id!, portions: 6, coastDays: 3, status: 'planned', remixPlan: [recipe('remix:chili-mac').id!], createdOn: TODAY }
  }

  it('never asks you to buy an optional food', () => {
    const oats = recipe('base:overnight-oats')
    const batch: Batch = { id: '2', recipeId: oats.id!, portions: 6, coastDays: 3, status: 'planned', remixPlan: [], createdOn: TODAY }
    const list = buildRestock('batch', input({ batch }))
    expect(item(list, 'Rolled oats')).toBeTruthy()
    for (const name of ['Greek yogurt (nonfat)', 'Chia seeds', 'Honey']) expect(item(list, name)).toBeUndefined()
  })

  it('cannot be made without a planned batch', () => {
    expect(buildRestock('batch', input()).unavailable).toMatch(/Plan a batch/)
  })

  it('buys the batch at its size and its remix extras, less what you have, with use-first flags', () => {
    const list = buildRestock('batch', input({ batch: chiliBatch(), pantry: [stock('Ground beef (80/20)', 200)] }))
    expect(item(list, 'Ground beef (80/20)')).toMatchObject({ grams: 300, reasons: ['For Big-pot chili'], useFirst: true })
    expect(item(list, 'Kidney beans (canned)')).toMatchObject({ grams: 800, useFirst: false })
    expect(item(list, 'Wheat pasta')).toMatchObject({ grams: 80, reasons: ['For Chili mac'] })
    // seasonings are checked in the cupboard, not bought by weight
    expect(item(list, 'Chili powder')).toBeUndefined()
    expect(list.cupboard.map((f) => f.name)).toContain('Chili powder')
    expect(list.covers).toBe('About 3 days from one cook')
  })

  it('adds an always-keep food on top of what the cook needs', () => {
    const staples: Staple[] = [{ ingredientId: food('Cheddar cheese').id!, keepQty: 200, unit: 'g' }]
    const list = buildRestock('batch', input({ batch: chiliBatch(), staples }))
    expect(item(list, 'Cheddar cheese')).toMatchObject({ grams: 230, reasons: ['For Chili mac', 'Keep stocked'] })
  })

  it('scales with the portions', () => {
    const list = buildRestock('batch', input({ batch: { ...chiliBatch(), portions: 3, remixPlan: [] } }))
    expect(item(list, 'Ground beef (80/20)')!.grams).toBe(250)
  })
})

describe('3-day mini-run', () => {
  it('fills the days your portions do not cover with plates, and buys their foods', () => {
    const plates = [recipe('plate:eggs-toast'), recipe('plate:yogurt-bowl')]
    const list = buildRestock('mini', input({ plates }))
    // six meals: three of each plate
    expect(item(list, 'Eggs')).toMatchObject({ grams: 300, reasons: ['For Eggs on toast'] })
    expect(item(list, 'Greek yogurt (nonfat)')).toMatchObject({ grams: 600 })
    expect(list.covers).toBe('About 3 days of easy food')
  })

  it('eats your portions first, every other one as a remix', () => {
    const chili = recipe('base:big-pot-chili')
    const portions: Leftover[] = [{ id: '1', recipeId: chili.id, servingsLeft: 4, cookedOn: TODAY, expiresOn: addDays(TODAY, 3) }]
    const list = buildRestock('mini', input({ portions, remixes: [recipe('remix:chili-mac')], plates: [recipe('plate:eggs-toast')] }))
    expect(item(list, 'Wheat pasta')).toMatchObject({ grams: 160 })
    // 6 meals less 4 portions: two plates
    expect(item(list, 'Eggs')).toMatchObject({ grams: 200 })
  })
})

describe('the recommended tier', () => {
  it('is the batch run when a batch needs shopping, a mini-run when food is low, else essentials', () => {
    const chili = recipe('base:big-pot-chili')
    const batch: Batch = { id: '1', recipeId: chili.id!, portions: 6, coastDays: 3, status: 'planned', remixPlan: [], createdOn: TODAY }
    const withBatch = input({ batch })
    expect(recommendTier(withBatch, { batch: buildRestock('batch', withBatch) })).toBe('batch')
    expect(recommendTier(input(), {})).toBe('mini')
    const fed = input({ portions: [{ id: 'p', recipeId: chili.id, servingsLeft: 4, cookedOn: TODAY, expiresOn: addDays(TODAY, 3) }] })
    expect(recommendTier(fed, {})).toBe('essentials')
  })
})
