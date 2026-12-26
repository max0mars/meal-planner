import { db } from '../db'
import type { Batch, Ingredient, Leftover, MealLog, Recipe, RestockTier, ShopRunItem, Staple, UsedPantry } from '../types'
import { DEFAULT_KEEPS_DAYS } from './batch'
import { addDays } from './expiry'
import { recipeNutrition } from './nutrition'
import { todayIso } from './pantry'
import { KEEP_EXTRA_DAYS, eatFirst, freezeChanges, thawChanges } from './portions'
import { boughtPantryItem } from './shopping'
import { takeFromPantry } from './takeFromPantry'

const nowIso = () => new Date().toISOString()

/** Takes what a recipe needs out of the pantry, and returns what it took so it can be put back. */
async function takeFood(recipe: Pick<Recipe, 'ingredients' | 'servings'>, servings: number, byId: Map<string, Ingredient>, today: string): Promise<UsedPantry[]> {
  const { changes, used } = takeFromPantry(recipe, servings, await db.pantryItems.toArray(), byId, today)
  for (const c of changes) {
    if (c.qty > 0) await db.pantryItems.update(c.item.id!, { qty: c.qty })
    else await db.pantryItems.delete(c.item.id!)
  }
  return used
}

/** Takes `count` portions from one entry, and returns what it took. An entry that is eaten up is removed. */
async function takePortions(p: Leftover, count: number): Promise<NonNullable<MealLog['usedPortions']>[number]> {
  const took = Math.min(count, p.servingsLeft)
  if (p.servingsLeft - took <= 0) await db.leftovers.delete(p.id!)
  else await db.leftovers.update(p.id!, { servingsLeft: p.servingsLeft - took })
  return { id: p.id!, took, before: p }
}

/** Eat one (or more) portions of cooked food. Returns the log entry's id, for Undo. */
export function eatPortion(id: string, info: { label: string; kcal: number; protein: number }, count = 1): Promise<string | undefined> {
  return db.transaction('rw', db.leftovers, db.mealLogs, async () => {
    const p = await db.leftovers.get(id)
    if (!p || p.servingsLeft <= 0) return undefined
    const used = await takePortions(p, count)
    return (await db.mealLogs.add({
      date: todayIso(),
      at: nowIso(),
      kind: 'portion',
      label: info.label,
      recipeId: p.recipeId,
      leftoverId: p.id,
      servingsEaten: used.took,
      kcal: info.kcal * used.took,
      protein: info.protein * used.took,
      usedPortions: [used],
    })) as string
  })
}

/**
 * Make and eat a plate, a remix or any recipe, one meal's worth: what it needs is taken from the pantry, and a remix also
 * takes its portions of the base (the ones to eat first). Returns the log entry's id, for Undo.
 */
export function eatRecipe(recipe: Recipe & { id: string }, byId: Map<string, Ingredient>): Promise<string> {
  const today = todayIso()
  return db.transaction('rw', [db.pantryItems, db.leftovers, db.mealLogs, db.recipes], async () => {
    const servings = recipe.servingsPerMeal || 1
    const usedPantry = await takeFood(recipe, servings, byId, today)
    const usedPortions: NonNullable<MealLog['usedPortions']> = []
    if (recipe.role === 'remix' && recipe.baseRecipeId != null) {
      let need = recipe.portionsUsed ?? 1
      const from = eatFirst((await db.leftovers.where('recipeId').equals(recipe.baseRecipeId).toArray()).filter((p) => (p.location ?? 'fridge') === 'fridge' && p.expiresOn >= today))
      for (const p of from) {
        if (need <= 0) break
        const used = await takePortions(p, need)
        need -= used.took
        usedPortions.push(used)
      }
    }
    // a remix counts its portions of the base too
    const n = recipeNutrition(recipe, byId)
    let kcal = n.kcalPerServing * servings
    let protein = n.proteinPerServing * servings
    for (const u of usedPortions) {
      const base = u.before.recipeId != null ? await db.recipes.get(u.before.recipeId) : undefined
      if (!base) continue
      const b = recipeNutrition(base, byId)
      kcal += b.kcalPerServing * u.took
      protein += b.proteinPerServing * u.took
    }
    return (await db.mealLogs.add({
      date: today,
      at: nowIso(),
      kind: recipe.role === 'plate' ? 'plate' : 'recipe',
      label: recipe.title,
      recipeId: recipe.id,
      servingsEaten: servings,
      kcal,
      protein,
      usedPantry: usedPantry.length > 0 ? usedPantry : undefined,
      usedPortions: usedPortions.length > 0 ? usedPortions : undefined,
    })) as string
  })
}

/** "I ate something else": counted as a meal, with numbers only if you give them. */
export function logOther(label = 'Something else', numbers: { kcal?: number; protein?: number } = {}): Promise<string> {
  return db.mealLogs.add({ date: todayIso(), at: nowIso(), kind: 'out', label, servingsEaten: 1, kcal: numbers.kcal ?? 0, protein: numbers.protein ?? 0 }) as Promise<string>
}

/** Undo eating: the log entry goes, and any food and portions it took are put back as they were. */
export function undoLog(id: string) {
  return db.transaction('rw', db.pantryItems, db.leftovers, db.mealLogs, async () => {
    const log = await db.mealLogs.get(id)
    if (!log) return
    for (const u of log.usedPantry ?? []) {
      const now = await db.pantryItems.get(u.id)
      if (now) await db.pantryItems.update(u.id, { qty: Math.round((now.qty + u.took) * 100) / 100 })
      else await db.pantryItems.put(u.before)
    }
    for (const u of log.usedPortions ?? []) {
      const now = await db.leftovers.get(u.id)
      if (now) await db.leftovers.update(u.id, { servingsLeft: now.servingsLeft + u.took })
      else await db.leftovers.put(u.before)
    }
    await db.mealLogs.delete(id)
  })
}

// ---------- portions ----------

export function freezePortions(id: string, count: number) {
  return db.transaction('rw', db.leftovers, async () => {
    const p = await db.leftovers.get(id)
    if (!p) return
    const { update, add } = freezeChanges(p, count, todayIso())
    await db.leftovers.update(id, update)
    if (add) await db.leftovers.add(add)
  })
}

export function thawPortions(id: string) {
  return db.leftovers.update(id, thawChanges(todayIso()))
}

/** Takes one portion out of the freezer to thaw, and leaves the rest frozen. */
export function thawOne(id: string) {
  return db.transaction('rw', db.leftovers, async () => {
    const p = await db.leftovers.get(id)
    if (!p) return
    if (p.servingsLeft <= 1) return void (await db.leftovers.update(id, thawChanges(todayIso())))
    const { id: _id, updatedAt: _u, ...rest } = p
    await db.leftovers.update(id, { servingsLeft: p.servingsLeft - 1 })
    await db.leftovers.add({ ...rest, ...thawChanges(todayIso()), servingsLeft: 1 })
  })
}

/** "Still good": a couple more days for food past its date that you have checked. */
export function keepPortions(id: string) {
  return db.leftovers.update(id, { expiresOn: addDays(todayIso(), KEEP_EXTRA_DAYS) })
}

/** Throws the food away. Returns it, so it can be put back with Undo. */
export async function tossPortions(id: string): Promise<Leftover | undefined> {
  const p = await db.leftovers.get(id)
  if (p) await db.leftovers.delete(id)
  return p
}

export function restorePortions(p: Leftover) {
  return db.leftovers.put(p)
}

// ---------- batches ----------

export function planBatch(batch: Omit<Batch, 'id' | 'status' | 'createdOn'>): Promise<string> {
  return db.batches.add({ ...batch, status: 'planned', createdOn: todayIso() }) as Promise<string>
}

export function updateBatch(id: string, changes: Partial<Batch>) {
  return db.batches.update(id, changes)
}

/** "Later": the batch stays planned, with no day, so it can never be late. */
export function batchLater(id: string) {
  return db.batches.update(id, { plannedFor: undefined })
}

/** Cook it another day. */
export function moveBatch(id: string, plannedFor: string, part?: Batch['part']) {
  return db.batches.update(id, { plannedFor, ...(part ? { part } : {}) })
}

/** "Not happening": the batch is dropped. What you bought for it stays in the kitchen. */
export function dropBatch(id: string) {
  return db.batches.update(id, { status: 'dropped' })
}

/**
 * The batch is cooked: what it took comes out of the pantry, and its portions go in the fridge (eat within what the
 * recipe keeps) and the freezer. `recipe` is the base as you cooked it.
 */
export function cookBatch(
  id: string,
  recipe: Recipe & { id: string },
  split: { fridge: number; freezer: number },
  byId: Map<string, Ingredient>,
): Promise<void> {
  const today = todayIso()
  return db.transaction('rw', db.batches, db.pantryItems, db.leftovers, async () => {
    const batch = await db.batches.get(id)
    if (!batch || batch.status === 'cooked') return
    const total = split.fridge + split.freezer
    await takeFood(recipe, batch.portions, byId, today)
    const common = { recipeId: recipe.id, name: recipe.title, batchId: id, portionsTotal: total, cookedOn: today }
    if (split.fridge > 0) await db.leftovers.add({ ...common, servingsLeft: split.fridge, expiresOn: addDays(today, recipe.keepsDays ?? DEFAULT_KEEPS_DAYS), location: 'fridge' })
    if (split.freezer > 0) await db.leftovers.add({ ...common, servingsLeft: split.freezer, expiresOn: addDays(today, 60), location: 'freezer' })
    await db.batches.update(id, { status: 'cooked', cookedOn: today, portions: total })
  })
}

// ---------- staples ----------

export function setStaple(staple: Staple) {
  return db.staples.put(staple)
}

export function removeStaple(ingredientId: string) {
  return db.staples.delete(ingredientId)
}

// ---------- shopping runs ----------

/** Starts a shopping run from a list. Any run still open is closed: there is only ever one list to shop from. */
export function startShopRun(tier: RestockTier, items: ShopRunItem[], batchId?: string): Promise<string> {
  return db.transaction('rw', db.shopRuns, async () => {
    const open = await db.shopRuns.where('status').equals('active').primaryKeys()
    for (const id of open) await db.shopRuns.update(id, { status: 'done' })
    return (await db.shopRuns.add({ tier, items, batchId, createdOn: todayIso(), status: 'active' })) as string
  })
}

export function toggleShopItem(runId: string, ingredientId: string) {
  return db.transaction('rw', db.shopRuns, async () => {
    const run = await db.shopRuns.get(runId)
    if (!run) return
    await db.shopRuns.update(runId, { items: run.items.map((i) => (i.ingredientId === ingredientId ? { ...i, checked: !i.checked } : i)) })
  })
}

/** Done shopping: everything ticked goes into the kitchen with its use-by date, and the run is closed. */
export function finishShopRun(runId: string, byId: Map<string, Ingredient>): Promise<number> {
  const today = todayIso()
  return db.transaction('rw', db.shopRuns, db.pantryItems, async () => {
    const run = await db.shopRuns.get(runId)
    if (!run) return 0
    const bought = run.items.filter((i) => i.checked && byId.has(i.ingredientId))
    if (bought.length > 0) await db.pantryItems.bulkAdd(bought.map((i) => boughtPantryItem(byId.get(i.ingredientId)!, i.grams, today)))
    await db.shopRuns.update(runId, { status: 'done' })
    return bought.length
  })
}

export function cancelShopRun(runId: string) {
  return db.shopRuns.delete(runId)
}
