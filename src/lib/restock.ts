import { CATEGORIES } from '../data/categories'
import type { Batch, Ingredient, Leftover, PantryItem, Recipe, RestockTier, ShopRunItem, Staple } from '../types'
import { batchSessions } from './batch'
import { addDays } from './expiry'
import { defaultLocation } from './pantry'
import type { CookSession } from './plan'
import { daysCovered, eatFirst } from './portions'
import { buildShoppingList } from './shopping'
import { toGrams } from './units'

/** Food that keeps this many days or fewer where it is usually stored is flagged "use first". */
export const USE_FIRST_DAYS = 5
/** The 3-day mini-run covers this many days. */
export const MINI_RUN_DAYS = 3

export const TIER_LABEL: Record<RestockTier, string> = {
  week: 'This week’s meals',
  essentials: 'Zero-prep essentials',
  mini: '3-day mini-run',
  batch: 'Batch cook run',
}

/** True for food that goes off within a few days: buy only what you need and eat it first. */
export function isPerishable(food: Pick<Ingredient, 'shelfLifeDays' | 'category'>): boolean {
  const days = food.shelfLifeDays[defaultLocation(food)] ?? food.shelfLifeDays.fridge
  return days != null && days <= USE_FIRST_DAYS
}

export interface RestockInput {
  today: string
  byId: Map<string, Ingredient>
  /** Recipes as you would cook them (flexible lines filled in), by id. Must include the batch's base and remixes. */
  recipes: Map<string, Recipe>
  pantry: PantryItem[]
  staples: Staple[]
  portions: Leftover[]
  portionsPerDay: number
  /** The planned batch, for a batch cook run. */
  batch?: Omit<Batch, 'id'>
  /** Plates you could make, best first. Used to fill the days a mini-run covers. */
  plates: Recipe[]
  /** Remixes you could make, for eating the portions you have in different ways. */
  remixes: Recipe[]
  /** What the usual week needs cooking or making over the next days. Missing means there is no usual week. */
  week?: CookSession[]
}

export interface RestockList {
  tier: RestockTier
  items: ShopRunItem[]
  /** Seasonings the recipes use, which are not bought by weight: check the cupboard. */
  cupboard: Ingredient[]
  /** How much eating it covers, in words. */
  covers: string
  /** Why the tier cannot be used, when it cannot ("Plan a batch first"). */
  unavailable?: string
}

const rank = (c: string) => {
  const i = CATEGORIES.findIndex((x) => x.id === c)
  return i === -1 ? CATEGORIES.length : i
}

/** Grams of a food in the pantry that are still good on `date`. Null when some of it cannot be weighed. */
function haveGrams(food: Ingredient, pantry: PantryItem[], date: string): number {
  let sum = 0
  for (const p of pantry) {
    if (p.ingredientId !== food.id || p.qty <= 0 || p.expiresOn < date) continue
    sum += toGrams(p.qty, p.unit, food) ?? 0
  }
  return sum
}

/** Meals over the next days, each a plate or a remix of a portion you have, so a mini-run buys their extras. */
function miniRunSessions(input: RestockInput): CookSession[] {
  const { today, portionsPerDay } = input
  const meals = MINI_RUN_DAYS * portionsPerDay
  const sessions: CookSession[] = []
  let meal = 0
  const dayOf = (n: number) => addDays(today, Math.floor(n / Math.max(1, portionsPerDay)))
  // Portions are eaten first. Every other one of each is eaten as a remix, so it does not get boring.
  for (const p of eatFirst(input.portions.filter((x) => x.expiresOn >= today))) {
    const remixes = input.remixes.filter((r) => r.baseRecipeId != null && r.baseRecipeId === p.recipeId)
    for (let i = 0; i < p.servingsLeft && meal < meals; i++, meal++) {
      const remix = remixes.length > 0 && i % 2 === 1 ? remixes[Math.floor(i / 2) % remixes.length] : undefined
      if (remix) sessions.push({ recipeId: remix.id!, cookOn: dayOf(meal), servings: 1, entries: [] })
    }
  }
  // the rest of the meals are plates, taking turns among the first few
  const plates = input.plates.slice(0, 3)
  for (let i = 0; meal < meals && plates.length > 0; i++, meal++) {
    sessions.push({ recipeId: plates[i % plates.length].id!, cookOn: dayOf(meal), servings: 1, entries: [] })
  }
  return sessions
}

/**
 * The shopping list for a restock tier, worked out from what you have:
 *  - essentials: your always-keep foods that are below the amount you like to keep;
 *  - mini: essentials, plus what about three days of plates and remixes need, beyond what your portions cover;
 *  - batch: essentials, plus the planned batch at its size, plus what its remixes need.
 * Shared foods are added up into one line, and pantry food still good when needed is taken off.
 * Optional foods are left off: the recipe works without them, so they are never a reason to buy.
 */
/** The recipes with their optional lines taken out: what you need to buy for, as opposed to what you could add. */
export function withoutOptional(recipes: RestockInput['recipes']): RestockInput['recipes'] {
  const out = new Map<string, Recipe>()
  for (const [id, r] of recipes) out.set(id, r.ingredients.some((l) => l.optional) ? { ...r, ingredients: r.ingredients.filter((l) => !l.optional) } : r)
  return out
}

export function buildRestock(tier: RestockTier, input: RestockInput): RestockList {
  const { today, byId, pantry } = input
  if (tier === 'batch' && !input.batch) {
    return { tier, items: [], cupboard: [], covers: 'One big cook', unavailable: 'Plan a batch cook first, then its shopping list is made here.' }
  }

  if (tier === 'week' && !input.week) return { tier, items: [], cupboard: [], covers: 'The next 7 days', unavailable: 'Set up your usual week of meals first.' }

  const sessions = tier === 'week' ? input.week! : tier === 'mini' ? miniRunSessions(input) : tier === 'batch' && input.batch ? batchSessions(input.batch, today) : []
  const list = buildShoppingList(sessions, withoutOptional(input.recipes), byId, pantry)

  const lines = new Map<string, ShopRunItem & { need: number; have: number }>()
  for (const item of [...list.toBuy, ...list.have]) {
    const titles = [...new Set(item.uses.map((u) => u.title))]
    lines.set(item.food.id!, {
      ingredientId: item.food.id!,
      grams: item.buyGrams,
      allPieces: item.allPieces,
      reasons: titles.map((t) => `For ${t}`),
      useFirst: isPerishable(item.food),
      checked: false,
      need: item.needGrams,
      have: item.haveGrams,
    })
  }
  // always-keep foods: enough on top of what the meals use to be back at the amount you keep
  for (const s of input.staples) {
    const food = byId.get(s.ingredientId)
    const keep = food ? toGrams(s.keepQty, s.unit, food) : null
    if (!food || keep == null || keep <= 0) continue
    const line = lines.get(food.id!)
    if (line) {
      line.grams = Math.max(0, line.need + keep - line.have)
      line.reasons.push('Keep stocked')
      if (s.unit !== 'piece') line.allPieces = false
      continue
    }
    const have = haveGrams(food, pantry, today)
    // stocked enough when at least half the keep amount is there: not worth a top-up yet
    if (have >= keep / 2) continue
    lines.set(food.id!, {
      ingredientId: food.id!,
      grams: keep - have,
      allPieces: s.unit === 'piece',
      reasons: ['Keep stocked'],
      useFirst: isPerishable(food),
      checked: false,
      need: keep,
      have,
    })
  }

  const items = [...lines.values()]
    .filter((l) => l.grams >= 1)
    .map(({ need: _need, have: _have, ...item }) => ({ ...item, grams: Math.ceil(item.grams) }))
    .sort((a, b) => {
      const fa = byId.get(a.ingredientId)!
      const fb = byId.get(b.ingredientId)!
      return rank(fa.category) - rank(fb.category) || fa.name.localeCompare(fb.name)
    })

  const covers =
    tier === 'week'
      ? 'The next 7 days, with your always-keep foods'
      : tier === 'essentials'
      ? 'Grab-and-eat basics'
      : tier === 'mini'
        ? `About ${MINI_RUN_DAYS} days of easy food`
        : `About ${input.batch!.coastDays} days from one cook`
  return { tier, items, cupboard: list.cupboard, covers }
}

/**
 * The tier to suggest: a batch cook run when a batch is planned and needs shopping, a mini-run when you have less than
 * a day and a half of food ready, otherwise the essentials.
 */
export function recommendTier(input: RestockInput, lists: Partial<Record<RestockTier, RestockList>>): RestockTier {
  if (input.week && (lists.week?.items.length ?? 0) > 0) return 'week'
  if (input.batch && (lists.batch?.items.length ?? 0) > 0) return 'batch'
  if (daysCovered(input.portions, input.portionsPerDay, input.today) < 1.5) return 'mini'
  return 'essentials'
}
