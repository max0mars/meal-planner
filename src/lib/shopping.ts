import { CATEGORIES } from '../data/categories'
import type { Ingredient, MealSlot, PantryItem, Recipe } from '../types'
import { defaultExpiry } from './expiry'
import { byDateThenSlot, foodsAsRecipe, foodsTitle, type CookSession } from './plan'
import { defaultLocation, defaultUnit } from './pantry'
import { formatAmount } from './scaling'
import { toGrams } from './units'

/** Seasonings and water are assumed to be in the cupboard, so they are not counted or listed with amounts. */
export function isStaple(food: Ingredient): boolean {
  return food.category === 'spices-herbs' || /^(water|salt)\b/i.test(food.name)
}

export interface ShopItem {
  food: Ingredient
  needGrams: number
  /** Grams in the pantry that will still be good on the day it is first needed. */
  haveGrams: number
  buyGrams: number
  /** The first day any meal needs it. */
  needBy: string
  /** Which meal of that day, so a trip later the same day is not counted as before it. */
  needBySlot: MealSlot
  uses: { title: string; date: string; slot: MealSlot; grams: number }[]
  /** True when every recipe counts it in pieces, so it can be shown in pieces ("6 eggs"). */
  allPieces: boolean
  /** True when some pantry stock could not be weighed, so the amount to buy may be too high. */
  unknownStock: boolean
}

export interface ShoppingList {
  toBuy: ShopItem[]
  /** Needed, but the pantry already covers it. */
  have: ShopItem[]
  /** Seasonings and water the recipes use: check the cupboard rather than buy by weight. */
  cupboard: Ingredient[]
  /** Ingredients whose amount could not be turned into a weight, so they are not in the totals. */
  unweighed: Ingredient[]
}

const categoryRank = (c: string) => {
  const i = CATEGORIES.findIndex((x) => x.id === c)
  return i === -1 ? CATEGORIES.length : i
}

/**
 * What to buy for a set of cooking sessions: each ingredient's total across all meals, less what the pantry has that will
 * still be good when it is first needed. Pantry food that has gone off by then is not counted.
 */
export function buildShoppingList(
  sessions: CookSession[],
  recipes: Map<string, Recipe>,
  byId: Map<string, Ingredient>,
  pantry: PantryItem[],
): ShoppingList {
  const needs = new Map<string, ShopItem>()
  const cupboard = new Map<string, Ingredient>()
  const unweighed = new Map<string, Ingredient>()
  const nonPieces = new Set<string>()

  for (const session of sessions) {
    const recipe = session.foods ? { title: foodsTitle(session.foods, byId), ...foodsAsRecipe(session.foods) } : recipes.get(session.recipeId)
    // already made: nothing left to buy for it
    if (session.done || !recipe || recipe.servings <= 0) continue
    const factor = session.servings / recipe.servings
    // foods you are borrowing for any meal of this cook are not yours to buy
    const borrowed = new Set(session.entries.flatMap((e) => e.borrowed ?? []))
    for (const line of recipe.ingredients) {
      const food = byId.get(line.ingredientId)
      if (!food || borrowed.has(food.id!)) continue
      if (isStaple(food)) {
        cupboard.set(food.id!, food)
        continue
      }
      const grams = toGrams(line.qty * factor, line.unit, food)
      if (grams == null) {
        unweighed.set(food.id!, food)
        continue
      }
      if (line.unit !== 'piece') nonPieces.add(food.id!)
      const item = needs.get(food.id!)
      const slot = session.entries[0]?.slot ?? 'breakfast' // no meal on record: assume the earliest, so a trip must come first
      const use = { title: recipe.title, date: session.cookOn, slot, grams }
      if (item) {
        item.needGrams += grams
        item.uses.push(use)
        if (byDateThenSlot({ date: session.cookOn, slot }, { date: item.needBy, slot: item.needBySlot }) < 0) {
          item.needBy = session.cookOn
          item.needBySlot = slot
        }
      } else {
        needs.set(food.id!, { food, needGrams: grams, haveGrams: 0, buyGrams: 0, needBy: session.cookOn, needBySlot: slot, uses: [use], allPieces: false, unknownStock: false })
      }
    }
  }

  const toBuy: ShopItem[] = []
  const have: ShopItem[] = []
  for (const item of needs.values()) {
    item.allPieces = !nonPieces.has(item.food.id!)
    for (const p of pantry) {
      if (p.ingredientId !== item.food.id || p.qty <= 0 || p.expiresOn < item.needBy) continue
      const g = toGrams(p.qty, p.unit, item.food)
      if (g == null) item.unknownStock = true
      else item.haveGrams += g
    }
    item.buyGrams = Math.max(0, item.needGrams - item.haveGrams)
    // under a gram is rounding noise, not something to buy
    ;(item.buyGrams >= 1 ? toBuy : have).push(item)
  }

  const order = (a: ShopItem, b: ShopItem) => categoryRank(a.food.category) - categoryRank(b.food.category) || a.food.name.localeCompare(b.food.name)
  return {
    toBuy: toBuy.sort(order),
    have: have.sort(order),
    cupboard: [...cupboard.values()].sort((a, b) => a.name.localeCompare(b.name)),
    unweighed: [...unweighed.values()],
  }
}

/** The category's name for a shopping aisle heading. */
export function aisleLabel(category: string): string {
  return CATEGORIES.find((c) => c.id === category)?.label ?? 'Other'
}

/** The pantry entry to create when you tick something off as bought: enough to cover what is needed, in a sensible unit. */
export function boughtPantryItem(food: Ingredient, buyGrams: number, today: string): Omit<PantryItem, 'id'> {
  const location = defaultLocation(food)
  const unit = defaultUnit(food)
  let qty = Math.ceil(buyGrams)
  let outUnit: PantryItem['unit'] = 'g'
  if (unit === 'piece' && food.gramsPerPiece) {
    qty = Math.ceil(buyGrams / food.gramsPerPiece - 1e-9)
    outUnit = 'piece'
  } else if (unit === 'ml') {
    const gramsPerMl = toGrams(1, 'ml', food)
    if (gramsPerMl) {
      qty = Math.ceil(buyGrams / gramsPerMl)
      outUnit = 'ml'
    }
  }
  return { ingredientId: food.id!, qty, unit: outUnit, purchasedOn: today, expiresOn: defaultExpiry(food, today, location), location }
}

/** An amount in the way you would buy it: pieces for eggs, millilitres for liquids, otherwise grams. */
export function formatBuy(food: Ingredient, grams: number, allPieces: boolean): string {
  if (allPieces && food.gramsPerPiece) return formatAmount(Math.ceil(grams / food.gramsPerPiece - 1e-9), 'piece')
  if (defaultUnit(food) === 'ml') {
    const gramsPerMl = toGrams(1, 'ml', food)
    if (gramsPerMl) return formatAmount(grams / gramsPerMl, 'ml')
  }
  return formatAmount(grams, 'g')
}
