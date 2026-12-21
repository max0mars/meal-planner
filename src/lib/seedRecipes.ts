import { db, ensureSettings, type MealPlannerDB } from '../db'
import type { Recipe, Unit } from '../types'
import type { RecipeIngredient } from '../types'

/**
 * Bump when recipes.seed.json gains recipes. Existing installs then receive only what is new, and a recipe you deleted is
 * never brought back.
 * 1: the first release on string ids (the starter recipes, as corrected over the earlier releases).
 */
export const BASELINE_RECIPES_VERSION = 1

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
export interface SeedLine {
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
export function toRecipeLine(l: SeedLine, idByName: Map<string, string>): Partial<RecipeIngredient> {
  const line: Partial<RecipeIngredient> = { ingredientId: idByName.get(l.name), qty: l.qty, unit: l.unit }
  if (l.optional) line.optional = true
  const anyOf = (l.anyOf ?? []).map((n) => idByName.get(n)).filter((id): id is string => id != null)
  if (anyOf.length > 0) line.anyOf = anyOf
  if (l.anyCategory) line.anyCategory = l.anyCategory
  if (l.label) line.label = l.label
  return line
}

/**
 * Adds the baseline recipes (from TheMealDB) once per release. Ingredients are stored by name in the seed file and looked
 * up here. Every seedId ever added is remembered, so a recipe you delete is never brought back, and one you edit is left
 * alone: later releases only add recipes this install has not seen before. A recipe's id is its seedId, so a second
 * device that seeds the same recipe makes the same row instead of a copy.
 */
export async function seedBaselineRecipes(database: MealPlannerDB = db): Promise<number> {
  const settings = await ensureSettings(database)
  if ((settings.baselineRecipesVersion ?? 0) >= BASELINE_RECIPES_VERSION) return 0

  const { default: seedJson } = await import('../data/recipes.seed.json')
  const seed = seedJson as SeedRecipe[]
  const idByName = new Map((await database.ingredients.toArray()).map((i) => [i.name, i.id]))

  // Everything ever added (even if since deleted), plus anything already in the table.
  const seen = new Set<string | undefined>([...(settings.baselineSeedIds ?? []), ...(await database.recipes.toArray()).map((r) => r.seedId)])

  const toAdd: Recipe[] = []
  for (const r of seed) {
    if (seen.has(r.seedId)) continue
    const lines = r.ingredients.map((l) => toRecipeLine(l, idByName))
    // Never add a recipe with an ingredient we cannot find: it would hide that ingredient from the sensitivity check.
    if (lines.some((l) => l.ingredientId == null)) continue
    toAdd.push({
      id: r.seedId,
      title: r.title,
      servings: r.servings,
      servingsEstimated: r.servingsEstimated ?? true,
      servingsPerMeal: 1,
      ingredients: lines as RecipeIngredient[],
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
  if (toAdd.length > 0) await database.recipes.bulkPut(toAdd)
  const everAdded = [...new Set([...(settings.baselineSeedIds ?? []), ...toAdd.map((r) => r.seedId!)])]
  await database.settings.update('settings', { baselineRecipesVersion: BASELINE_RECIPES_VERSION, baselineSeedIds: everAdded })
  return toAdd.length
}
