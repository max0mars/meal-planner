import type { Ingredient, MealSlot, RecipeIngredient } from '../types'

export const SLOT_ORDER: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack']

const slotRank = (s: MealSlot) => SLOT_ORDER.indexOf(s)

export function byDateThenSlot(a: { date: string; slot: MealSlot }, b: { date: string; slot: MealSlot }): number {
  return a.date.localeCompare(b.date) || slotRank(a.slot) - slotRank(b.slot)
}

/** "Eggs, White bread and Apple": what a meal of plain foods is called. */
export function foodsTitle(foods: RecipeIngredient[], byId: Map<string, Ingredient>): string {
  const names = [...new Set(foods.map((f) => byId.get(f.ingredientId)?.name).filter((n): n is string => !!n))]
  if (names.length <= 1) return names[0] ?? 'Some foods'
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`
}

/** A meal of plain foods, read as a recipe of one serving, so it can be counted, shopped for and taken from the pantry. */
export function foodsAsRecipe(foods: RecipeIngredient[]) {
  return { servings: 1, ingredients: foods }
}

/** One cooking of a recipe, as a shopping list sees it. */
export interface CookSession {
  recipeId: string
  /** The day it is cooked. */
  cookOn: string
  /** Total servings to cook. */
  servings: number
  /** The meals it feeds, when known. The first one decides how early the food is needed. */
  entries: { slot?: MealSlot; borrowed?: string[] }[]
  /** Nothing more to buy for it. */
  done?: boolean
  /** For a plain-foods session (then `recipeId` is empty): the foods, for one serving. */
  foods?: RecipeIngredient[]
}
