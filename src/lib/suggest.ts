import type { Ingredient, Leftover, PantryItem, Recipe } from '../types'
import { pantryMatch, type PantryMatch } from './pantryMatch'
import { eatFirst, portionStatus, where, type PortionStatus } from './portions'

type R = Recipe & { id: number }

/** A remix counts as quick at this many minutes or fewer. */
export const QUICK_REMIX_MINUTES = 15

export type NowCard =
  | { kind: 'portion'; portion: Leftover; status: PortionStatus }
  | { kind: 'remix'; recipe: R; portion: Leftover; match: PantryMatch }
  | { kind: 'plate'; recipe: R; match: PantryMatch }

export interface SuggestInput {
  portions: Leftover[]
  /** Recipes you can eat (nothing you avoid, nothing you disliked), as you would make them. */
  recipes: R[]
  pantry: PantryItem[]
  byId: Map<number, Ingredient>
  today: string
}

const usable = (p: Leftover, today: string) => where(p) === 'fridge' && p.servingsLeft > 0 && p.expiresOn >= today

/** Remixes you can make right now: the base has enough portions in the fridge and the kitchen has the extras. */
export function makeableRemixes(input: SuggestInput): { recipe: R; portion: Leftover; match: PantryMatch }[] {
  const { today } = input
  const fridge = eatFirst(input.portions.filter((p) => usable(p, today)))
  const out: { recipe: R; portion: Leftover; match: PantryMatch; order: number }[] = []
  for (const recipe of input.recipes) {
    if (recipe.role !== 'remix' || recipe.baseRecipeId == null) continue
    const order = fridge.findIndex((p) => p.recipeId === recipe.baseRecipeId && p.servingsLeft >= (recipe.portionsUsed ?? 1))
    if (order < 0) continue
    const match = pantryMatch(recipe, input.pantry, input.byId, today, today)
    if (match.missing.length > 0) continue
    out.push({ recipe, portion: fridge[order], match, order })
  }
  // remixes of the food to eat first come first, then the ones that use up the most food going off, then the quickest
  return out
    .sort((a, b) => a.order - b.order || b.match.soon.length - a.match.soon.length || a.recipe.estMinutes - b.recipe.estMinutes || a.recipe.title.localeCompare(b.recipe.title))
    .map(({ order: _order, ...rest }) => rest)
}

/** Plates you can put together right now from what is in the kitchen, the ones using up food going off first. */
export function makeablePlates(input: SuggestInput): { recipe: R; match: PantryMatch }[] {
  return input.recipes
    .filter((r) => r.role === 'plate')
    .map((recipe) => ({ recipe, match: pantryMatch(recipe, input.pantry, input.byId, input.today, input.today) }))
    .filter((x) => x.match.missing.length === 0)
    .sort(
      (a, b) =>
        b.match.soon.length - a.match.soon.length ||
        (b.recipe.rating === 'like' ? 1 : 0) - (a.recipe.rating === 'like' ? 1 : 0) ||
        a.recipe.title.localeCompare(b.recipe.title),
    )
}

/**
 * Up to three easy things to eat right now, in this order: the cooked food to eat first, a quick remix of something
 * cooked, and a plate you can put together. If there are fewer kinds, more of the others fill in.
 */
export function nowCards(input: SuggestInput, limit = 3): NowCard[] {
  const { today } = input
  const fridge = eatFirst(input.portions.filter((p) => usable(p, today)))
  const remixes = makeableRemixes(input).filter((r) => r.recipe.estMinutes <= QUICK_REMIX_MINUTES)
  const plates = makeablePlates(input)

  const first: NowCard[] = []
  const more: NowCard[] = []
  fridge.forEach((p, i) => (i === 0 ? first : more).push({ kind: 'portion', portion: p, status: portionStatus(p, today) }))
  remixes.forEach((r, i) => (i === 0 ? first : more).push({ kind: 'remix', ...r }))
  plates.forEach((p, i) => (i === 0 ? first : more).push({ kind: 'plate', ...p }))
  return [...first, ...more].slice(0, limit)
}

export interface RescueIdea {
  recipe: R
  match: PantryMatch
  /** You have everything for it. */
  nothingToBuy: boolean
}

/**
 * When plans fall apart: what to make from what is left. Remixes of cooked food you have, plates, and low-effort bases,
 * best first by how much food going off they use up, then how little they need bought.
 */
export function rescueIdeas(input: SuggestInput, limit = 5): RescueIdea[] {
  const { today } = input
  const fridge = input.portions.filter((p) => usable(p, today))
  const scored: (RescueIdea & { score: number })[] = []
  for (const recipe of input.recipes) {
    const remixOfMine = recipe.role === 'remix' && fridge.some((p) => p.recipeId === recipe.baseRecipeId && p.servingsLeft >= (recipe.portionsUsed ?? 1))
    const lowEffortBase = recipe.role === 'base' && (recipe.effort ?? 2) <= 2
    if (!remixOfMine && recipe.role !== 'plate' && !lowEffortBase) continue
    const match = pantryMatch(recipe, input.pantry, input.byId, today, today)
    const nothingToBuy = match.missing.length === 0
    if (!remixOfMine && !nothingToBuy && match.soon.length === 0) continue
    const score = match.soon.length * 3 + (nothingToBuy ? 3 : -match.missing.length) + (remixOfMine ? 2 : 0) + (recipe.role === 'plate' ? 0.5 : 0)
    scored.push({ recipe, match, nothingToBuy, score })
  }
  return scored
    .sort((a, b) => b.score - a.score || a.recipe.estMinutes - b.recipe.estMinutes || a.recipe.title.localeCompare(b.recipe.title))
    .slice(0, limit)
    .map(({ score: _score, ...rest }) => rest)
}

/** Bases to suggest for a batch cook: the ones you have the most of, using up food going off, low effort first. */
export function suggestBases(input: SuggestInput, limit = 3): { recipe: R; match: PantryMatch }[] {
  return input.recipes
    .filter((r) => r.role === 'base')
    .map((recipe) => ({ recipe, match: pantryMatch(recipe, input.pantry, input.byId, input.today, input.today) }))
    .sort((a, b) => {
      const score = (x: { recipe: R; match: PantryMatch }) =>
        x.match.soon.length * 2 + (x.match.total > 0 ? (3 * x.match.have) / x.match.total : 0) - (x.recipe.effort ?? 2) * 0.5 + (x.recipe.rating === 'like' ? 1 : 0)
      return score(b) - score(a) || a.recipe.title.localeCompare(b.recipe.title)
    })
    .slice(0, limit)
}
