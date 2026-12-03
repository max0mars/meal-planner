import { db, ensureSettings, type MealPlannerDB } from '../db'
import type { Ingredient, Recipe, RecipeIngredient, Unit } from '../types'
import { pickFood } from './flexible'
import { legacyServingsGuess } from './guessServings'
import { recipeNutrition } from './nutrition'
import { SEED_FIXES, type FixLine } from './seedFixes'

/**
 * Bump when recipes.seed.json gains recipes or corrections. Existing installs then receive only what is new.
 * 1: first release (servings guessed as calories / 600).
 * 2: servings guessed from the kind of dish and marked as a guess; first-release guesses are corrected.
 * 3: servings and times published by the original recipe pages replace the guesses wherever they were found.
 * 4: every recipe has a one-sentence description and a cuisine; existing recipes get them only where they have none.
 * 5: plain everyday recipes added (bowls, pastas, a protein with rice and vegetables, simple breakfasts).
 * 6: dessert recipes removed; installed baseline desserts are deleted unless they are on your plan.
 * 7: ingredient amounts corrected on the piri-piri chicken.
 * 8: ingredient amounts and servings corrected on recipes whose import misread them (see SEED_FIXES); only recipes still as shipped.
 * 9: more corrections, for every recipe whose page publishes servings and nutrition.
 * 10: the first flexible recipe (meat sauce pasta: any meat, pasta and sauce, with optional onion and garlic).
 * 11: meat sauce pasta becomes one hearty meal (half a box of pasta, half a jar of sauce, 2 sausages, an onion).
 * 12: ground beef is one food: the lean (93/7) food is folded into Ground beef wherever it was used.
 */
export const BASELINE_RECIPES_VERSION = 12

/**
 * Starter recipes rewritten in a later release. A recipe is replaced (ingredients, servings, time and steps) only while
 * its ingredients are still exactly as `was` shipped, ignoring a food you picked on a flexible line; otherwise you changed
 * it, and it is left alone.
 */
const REWRITTEN: { seedId: string; before: number; was: SeedLine[] }[] = [
  {
    seedId: 'basic:meat-sauce-pasta',
    before: 11,
    was: [
      { name: 'Ground beef', qty: 450, unit: 'g', label: 'Meat', anyCategory: 'meat' },
      { name: 'Wheat pasta', qty: 340, unit: 'g', label: 'Pasta', anyOf: ['Whole wheat pasta', 'Gluten-free pasta'] },
      { name: 'Tomato sauce', qty: 680, unit: 'g', label: 'Pasta sauce', anyOf: ['Canned tomatoes'] },
      { name: 'Onion', qty: 1, unit: 'piece', optional: true },
      { name: 'Garlic', qty: 3, unit: 'piece', optional: true },
      { name: 'Olive oil', qty: 1, unit: 'tbsp' },
    ],
  },
]

async function applyRewrites(database: MealPlannerDB, installed: number, seed: SeedRecipe[], idByName: Map<string, number>) {
  const seedById = new Map(seed.map((s) => [s.seedId, s]))
  for (const rw of REWRITTEN) {
    const fresh = seedById.get(rw.seedId)
    if (installed >= rw.before || !fresh) continue
    // the amounts and units as shipped; a picked food changes which food a flexible line holds, so only those are compared
    const shape = (lines: { qty: number; unit: Unit }[]) => JSON.stringify(lines.map((l) => [l.qty, l.unit]))
    const fixedFoods = (lines: { ingredientId?: number; anyCategory?: string; anyOf?: number[] }[]) =>
      JSON.stringify(lines.map((l) => (l.anyCategory || l.anyOf?.length ? 'flex' : l.ingredientId)))
    const was = rw.was.map((l) => toRecipeLine(l, idByName))
    for (const r of await database.recipes.filter((x) => x.seedId === rw.seedId).toArray()) {
      if (shape(r.ingredients) !== shape(was as { qty: number; unit: Unit }[]) || fixedFoods(r.ingredients) !== fixedFoods(was)) continue
      const lines = fresh.ingredients.map((l) => toRecipeLine(l, idByName))
      if (lines.some((l) => l.ingredientId == null)) continue
      // a food you picked on a flexible line stays picked
      const ingredients = (lines as RecipeIngredient[]).map((l) => {
        const old = r.ingredients.find((o) => o.picked && o.label != null && o.label === l.label)
        return old ? pickFood(l, old.ingredientId) : l
      })
      await database.recipes.update(r.id!, { ingredients, servings: fresh.servings, estMinutes: fresh.estMinutes, steps: fresh.steps })
    }
  }
}

interface SeedRecipe {
  seedId: string
  title: string
  description?: string
  cuisine?: string
  category: string | null
  source: string
  servings: number
  /** False when `servings` is what the original recipe published. */
  servingsEstimated?: boolean
  estMinutes: number
  /** False when `estMinutes` is what the original recipe published. */
  timeEstimated?: boolean
  ingredients: SeedLine[]
  steps: string[]
}

/** An ingredient by name. Flexible and optional lines carry their extra details (see src/lib/flexible.ts). */
interface SeedLine {
  name: string
  qty: number
  unit: Unit
  optional?: boolean
  /** Other foods, by name, that can be used. */
  anyOf?: string[]
  anyCategory?: string
  label?: string
}

/** A seed line as stored. Choices whose food this install does not have are left out. */
function toRecipeLine(l: SeedLine, idByName: Map<string, number>): Partial<RecipeIngredient> {
  const line: Partial<RecipeIngredient> = { ingredientId: idByName.get(l.name), qty: l.qty, unit: l.unit }
  if (l.optional) line.optional = true
  const anyOf = (l.anyOf ?? []).map((n) => idByName.get(n)).filter((id): id is number => id != null)
  if (anyOf.length > 0) line.anyOf = anyOf
  if (l.anyCategory) line.anyCategory = l.anyCategory
  if (l.label) line.label = l.label
  return line
}

/**
 * Release 1 guessed servings as calories / 600, which made every recipe look like about 600 kcal a serving.
 * If a stored recipe still has exactly that guess, replace it with the better one. If it differs, you changed it
 * yourself, so keep your number and just stop calling it a guess.
 */
async function correctFirstReleaseServings(database: MealPlannerDB, seed: SeedRecipe[], byId: Map<number, Ingredient>) {
  const seedById = new Map(seed.map((s) => [s.seedId, s]))
  for (const r of await database.recipes.toArray()) {
    if (!r.seedId || r.servingsEstimated !== undefined) continue
    const fresh = seedById.get(r.seedId)
    if (!fresh) continue
    const stillTheOldGuess = r.servings === legacyServingsGuess(recipeNutrition({ ...r, servings: 1 }, byId).totalKcal)
    await database.recipes.update(r.id!, stillTheOldGuess ? { servings: fresh.servings, servingsEstimated: true } : { servingsEstimated: false })
  }
}

/**
 * Corrects starter recipes whose import was wrong (see SEED_FIXES). A change is only made to a recipe that still has what
 * shipped: ingredient lines that are not exactly as they were, or servings you have changed, are left as you made them.
 */
async function applySeedFixes(database: MealPlannerDB, idByName: Map<string, number>) {
  const toLine = (l: FixLine) => ({ ingredientId: idByName.get(l.name), qty: l.qty, unit: l.unit })
  for (const fix of SEED_FIXES) {
    for (const r of await database.recipes.filter((x) => x.seedId === fix.seedId).toArray()) {
      const changes: Partial<Recipe> = {}
      let ingredients = r.ingredients
      if (fix.was && fix.now) {
        const was = fix.was.map(toLine)
        const now = fix.now.map(toLine)
        const at = was.map((w) => ingredients.findIndex((l) => l.ingredientId === w.ingredientId && l.qty === w.qty && l.unit === w.unit))
        if (!at.some((i) => i < 0) && !now.some((l) => l.ingredientId == null)) {
          ingredients = ingredients.map((l, i) => (at.includes(i) ? now[at.indexOf(i)] : l)) as Recipe['ingredients']
        }
      }
      for (const add of (fix.add ?? []).map(toLine)) {
        if (add.ingredientId != null && !ingredients.some((l) => l.ingredientId === add.ingredientId)) ingredients = [...ingredients, add] as Recipe['ingredients']
      }
      const dropIds = (fix.drop ?? []).map((n) => idByName.get(n))
      if (dropIds.length > 0) {
        const kept = ingredients.filter((l) => !dropIds.includes(l.ingredientId))
        if (kept.length !== ingredients.length) ingredients = kept
      }
      if (ingredients !== r.ingredients) changes.ingredients = ingredients
      if (fix.servings && r.servings === fix.servings.was) {
        changes.servings = fix.servings.now
        changes.servingsEstimated = fix.servings.estimated
      }
      if (Object.keys(changes).length > 0) await database.recipes.update(r.id!, changes)
    }
  }
}

/** Desserts that shipped with the app are removed from installs that already have them, unless a meal in your plan uses one. */
async function removeBaselineDesserts(database: MealPlannerDB) {
  const planned = new Set((await database.mealPlan.toArray()).map((e) => e.recipeId))
  const gone = (await database.recipes.toArray()).filter((r) => r.seedId && r.category === 'Dessert' && !planned.has(r.id!))
  if (gone.length > 0) await database.recipes.bulkDelete(gone.map((r) => r.id!))
}

/** The placeholder time every starter recipe had before times were taken from the original pages. */
const PLACEHOLDER_MINUTES = 45

/**
 * Where the original page published servings or a time, use that. Only recipes still showing the app's own guess
 * are touched: a servings number you set (the flag is then false) or a time you changed is left exactly as it is.
 */
async function refreshFromSources(database: MealPlannerDB, seed: SeedRecipe[]) {
  const seedById = new Map(seed.map((s) => [s.seedId, s]))
  for (const r of await database.recipes.toArray()) {
    const fresh = r.seedId ? seedById.get(r.seedId) : undefined
    if (!fresh) continue
    const changes: Partial<Recipe> = {}
    if (r.servingsEstimated === true && fresh.servingsEstimated === false) {
      changes.servings = fresh.servings
      changes.servingsEstimated = false
    }
    if (r.timeEstimated !== false && r.estMinutes === PLACEHOLDER_MINUTES && fresh.timeEstimated === false) {
      changes.estMinutes = fresh.estMinutes
      changes.timeEstimated = false
    }
    // Descriptions and cuisines are only ever filled in where missing: text you wrote yourself is never replaced.
    if (!r.description && fresh.description) changes.description = fresh.description
    if (!r.cuisine && fresh.cuisine) changes.cuisine = fresh.cuisine
    if (Object.keys(changes).length > 0) await database.recipes.update(r.id!, changes)
  }
}

/**
 * Ground beef is one food now. The lean (93/7) food is folded into Ground beef: every recipe line, flexible choice,
 * pantry lot, meal of plain foods and pantry undo record that used it is pointed at the Ground beef food, then the lean one is
 * removed. Nothing is lost, only the name changes. Does nothing when there is no lean food.
 */
async function mergeLeanBeef(database: MealPlannerDB): Promise<void> {
  const lean = await database.ingredients.where('name').equals('Ground beef (93/7)').first()
  const keep = await database.ingredients.where('name').equals('Ground beef').first()
  if (!lean || !keep) return
  const leanId = lean.id!
  const keepId = keep.id!
  const uses = (id: number | undefined) => id === leanId
  // a recipe line, or a flexible line where the lean food is one of the choices
  const mapLine = <T extends { ingredientId: number; anyOf?: number[] }>(l: T): T => ({
    ...l,
    ...(uses(l.ingredientId) ? { ingredientId: keepId } : {}),
    ...(l.anyOf ? { anyOf: [...new Set(l.anyOf.map((i) => (i === leanId ? keepId : i)))] } : {}),
  })

  for (const r of await database.recipes.toArray()) {
    if (!r.ingredients.some((l) => uses(l.ingredientId) || l.anyOf?.includes(leanId))) continue
    await database.recipes.update(r.id!, { ingredients: r.ingredients.map(mapLine) as Recipe['ingredients'] })
  }
  for (const e of await database.mealPlan.toArray()) {
    const foods = e.foods?.some((l) => uses(l.ingredientId)) ? e.foods.map(mapLine) : undefined
    const undo = e.usedPantry?.some((u) => uses(u.before.ingredientId))
      ? e.usedPantry!.map((u) => (uses(u.before.ingredientId) ? { ...u, before: { ...u.before, ingredientId: keepId } } : u))
      : undefined
    if (foods || undo) await database.mealPlan.update(e.id!, { ...(foods ? { foods } : {}), ...(undo ? { usedPantry: undo } : {}) })
  }
  for (const p of await database.pantryItems.toArray()) {
    if (uses(p.ingredientId)) await database.pantryItems.update(p.id!, { ingredientId: keepId })
  }
  await database.ingredients.delete(leanId)
}

/**
 * Adds the baseline recipes (from TheMealDB) once per release. Ingredients are stored by name in the
 * seed file and looked up here, because database ids differ between installs. Every seedId ever added is
 * remembered, so a recipe you delete is never brought back, and one you edit is left alone: later releases
 * only add recipes this install has not seen before.
 */
export async function seedBaselineRecipes(database: MealPlannerDB = db): Promise<number> {
  const settings = await ensureSettings(database)
  if ((settings.baselineRecipesVersion ?? 0) >= BASELINE_RECIPES_VERSION) return 0

  const { default: seedJson } = await import('../data/recipes.seed.json')
  const seed = seedJson as SeedRecipe[]
  // before the foods are read below, so every later step sees one ground beef
  if ((settings.baselineRecipesVersion ?? 0) < 12) await mergeLeanBeef(database)
  const ingredients = await database.ingredients.toArray()
  const idByName = new Map(ingredients.map((i) => [i.name, i.id!]))
  const byId = new Map(ingredients.map((i) => [i.id!, i]))

  const installed = settings.baselineRecipesVersion ?? 0
  if (installed >= 1 && installed < 6) await removeBaselineDesserts(database)
  if (installed >= 1 && installed < 9) await applySeedFixes(database, idByName)
  if (installed === 1) await correctFirstReleaseServings(database, seed, byId)
  if (installed >= 1) await refreshFromSources(database, seed)
  if (installed >= 1) await applyRewrites(database, installed, seed, idByName)

  // Everything ever added (even if since deleted), plus anything already in the table.
  const seen = new Set<string | undefined>([...(settings.baselineSeedIds ?? []), ...(await database.recipes.toArray()).map((r) => r.seedId)])

  const toAdd: Recipe[] = []
  for (const r of seed) {
    if (seen.has(r.seedId)) continue
    const lines = r.ingredients.map((l) => toRecipeLine(l, idByName))
    // Never add a recipe with an ingredient we cannot find: it would hide that ingredient from the sensitivity check.
    if (lines.some((l) => l.ingredientId == null)) continue
    toAdd.push({
      title: r.title,
      servings: r.servings,
      servingsEstimated: r.servingsEstimated ?? true,
      servingsPerMeal: 1,
      ingredients: lines as Recipe['ingredients'],
      steps: r.steps,
      estMinutes: r.estMinutes,
      timeEstimated: r.timeEstimated ?? true,
      actualMinutesHistory: [],
      source: r.source,
      seedId: r.seedId,
      category: r.category ?? undefined,
      description: r.description,
      cuisine: r.cuisine,
    })
  }
  if (toAdd.length > 0) await database.recipes.bulkAdd(toAdd)
  const everAdded = [...new Set([...(settings.baselineSeedIds ?? []), ...toAdd.map((r) => r.seedId!)])]
  await database.settings.update(1, { baselineRecipesVersion: BASELINE_RECIPES_VERSION, baselineSeedIds: everAdded })
  return toAdd.length
}
