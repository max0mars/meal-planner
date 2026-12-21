import 'fake-indexeddb/auto'
import { beforeAll, describe, expect, it } from 'vitest'
import { db } from '../db'
import type { Ingredient, Leftover, PantryItem, Recipe } from '../types'
import { addDays } from './expiry'
import { seedIfEmpty } from './seed'
import { seedBases } from './seedBases'
import { nowCards, rescueIdeas, suggestBases, type SuggestInput } from './suggest'

const TODAY = '2026-12-20'
let byId: Map<string, Ingredient>
let recipes: (Recipe & { id: number })[]
const food = (name: string) => [...byId.values()].find((i) => i.name === name)!
const recipe = (seedId: string) => recipes.find((r) => r.seedId === seedId)!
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
  recipes = (await db.recipes.toArray()) as (Recipe & { id: number })[]
})

const input = (over: Partial<SuggestInput>): SuggestInput => ({ portions: [], recipes, pantry: [], byId, today: TODAY, ...over })
const chiliPortion = (over: Partial<Leftover> = {}): Leftover => ({
  id: '1',
  recipeId: recipe('base:big-pot-chili').id,
  name: 'Big-pot chili',
  servingsLeft: 3,
  cookedOn: TODAY,
  expiresOn: addDays(TODAY, 2),
  location: 'fridge',
  ...over,
})

describe('what to eat now', () => {
  it('is nothing when there is no cooked food and nothing to make a plate from', () => {
    expect(nowCards(input({}))).toEqual([])
  })

  it('puts the cooked food first, then a quick remix you can make, then a plate', () => {
    const pantry = [stock('Wheat pasta', 500), stock('Cheddar cheese', 200), stock('Greek yogurt (nonfat)', 500), stock('Blueberries', 200)]
    const cards = nowCards(input({ portions: [chiliPortion()], pantry }))
    expect(cards.map((c) => c.kind)).toEqual(['portion', 'remix', 'plate'])
    expect(cards[1].kind === 'remix' && cards[1].recipe.title).toBe('Chili mac')
    expect(cards[2].kind === 'plate' && cards[2].recipe.title).toBe('Yogurt bowl')
  })

  it('leaves out remixes and plates you are missing something for, and frozen or past-date food', () => {
    const cards = nowCards(input({ portions: [chiliPortion({ location: 'freezer', expiresOn: addDays(TODAY, 50) }), chiliPortion({ id: '2', expiresOn: addDays(TODAY, -1) })], pantry: [stock('Wheat pasta', 500)] }))
    expect(cards).toEqual([])
  })

  it('never suggests something you avoid: only the recipes passed in count', () => {
    const pantry = [stock('Greek yogurt (nonfat)', 500), stock('Blueberries', 200)]
    expect(nowCards(input({ pantry, recipes: recipes.filter((r) => r.seedId !== 'plate:yogurt-bowl') }))).toEqual([])
  })
})

describe('when plans fall apart', () => {
  it('puts first what uses up food going off and needs nothing bought', () => {
    const pantry = [stock('Eggs', 6, 'piece', addDays(TODAY, 1)), stock('Whole wheat bread', 4, 'piece'), stock('Butter', 100)]
    const ideas = rescueIdeas(input({ pantry }))
    expect(ideas[0].recipe.title).toBe('Eggs on toast')
    expect(ideas[0].nothingToBuy).toBe(true)
    expect(ideas[0].match.soon).toContain('Eggs')
  })

  it('includes remixes of cooked food you have', () => {
    const ideas = rescueIdeas(input({ portions: [chiliPortion()], pantry: [stock('Potato', 2, 'piece'), stock('Cheddar cheese', 100)] }))
    expect(ideas.map((i) => i.recipe.title)).toContain('Chili baked potato')
  })
})

describe('bases to batch cook', () => {
  it('puts first the one you have most of', () => {
    const pantry = [stock('Lentils', 500), stock('Coconut milk (canned)', 400, 'ml'), stock('Canned tomatoes', 400), stock('Vegetable broth', 1000, 'ml')]
    expect(suggestBases(input({ pantry }))[0].recipe.title).toBe('Easy lentil dal')
    expect(suggestBases(input({}))).toHaveLength(3)
  })
})
