import { db, ensureSettings, type MealPlannerDB } from '../db'
import type { Recipe, RecipeRole } from '../types'
import { toRecipeLine, type SeedLine } from './seedRecipes'

/**
 * Bump when bases.seed.json gains recipes. Existing installs then receive only what is new, and a recipe you deleted is
 * never brought back.
 * 1: ten bases, each with three remixes, and eight plates.
 */
export const BASES_VERSION = 1

export interface BaseSeed {
  seedId: string
  role: RecipeRole
  title: string
  description: string
  category?: string
  servings: number
  estMinutes: number
  activeMinutes?: number
  effort: 1 | 2 | 3
  keepsDays?: number
  freezes?: boolean
  baseSeedId?: string
  portionsUsed?: number
  ingredients: SeedLine[]
  steps: string[]
}

/** The seed as a recipe, or null when one of its foods is not in this install (it would escape the sensitivity check). */
export function seedToRecipe(s: BaseSeed, idByName: Map<string, string>): Recipe | null {
  const lines = s.ingredients.map((l) => toRecipeLine(l, idByName))
  if (lines.some((l) => l.ingredientId == null)) return null
  return {
    id: s.seedId,
    title: s.title,
    description: s.description,
    category: s.category,
    servings: s.servings,
    servingsPerMeal: 1,
    servingsEstimated: false,
    ingredients: lines as Recipe['ingredients'],
    steps: s.steps,
    estMinutes: s.estMinutes,
    timeEstimated: false,
    actualMinutesHistory: [],
    seedId: s.seedId,
    role: s.role,
    effort: s.effort,
    activeMinutes: s.activeMinutes,
    keepsDays: s.keepsDays,
    freezes: s.freezes,
    baseSeedId: s.baseSeedId,
    portionsUsed: s.portionsUsed,
  }
}

/**
 * Adds the bases, remixes and plates once per release, the same way as the starter recipes: foods are looked up by name,
 * and every seedId ever added is remembered. Each remix is linked to its base on this install.
 */
export async function seedBases(database: MealPlannerDB = db): Promise<number> {
  const settings = await ensureSettings(database)
  if ((settings.basesVersion ?? 0) >= BASES_VERSION) return 0

  const { default: seedJson } = await import('../data/bases.seed.json')
  const seed = seedJson as BaseSeed[]
  const idByName = new Map((await database.ingredients.toArray()).map((i) => [i.name, i.id]))
  const seen = new Set<string | undefined>([...(settings.baseSeedIds ?? []), ...(await database.recipes.toArray()).map((r) => r.seedId)])

  const fresh = seed.filter((s) => !seen.has(s.seedId)).map((s) => seedToRecipe(s, idByName)).filter((r): r is Recipe => r != null)
  // bases and plates first, so the remixes can find their base
  const added = [...fresh.filter((r) => r.role !== 'remix'), ...fresh.filter((r) => r.role === 'remix')]
  if (added.length > 0) await database.recipes.bulkPut(added)

  // link every remix to its base (also ones added earlier whose base came later)
  const all = await database.recipes.toArray()
  const idBySeed = new Map(all.filter((r) => r.seedId).map((r) => [r.seedId!, r.id!]))
  for (const r of all) {
    if (r.role !== 'remix' || r.baseRecipeId != null || !r.baseSeedId) continue
    const baseId = idBySeed.get(r.baseSeedId)
    if (baseId != null) await database.recipes.update(r.id!, { baseRecipeId: baseId })
  }

  const everAdded = [...new Set([...(settings.baseSeedIds ?? []), ...added.map((r) => r.seedId!)])]
  await database.settings.update('settings', { basesVersion: BASES_VERSION, baseSeedIds: everAdded })
  return added.length
}
