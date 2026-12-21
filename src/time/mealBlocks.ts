import type { Batch, MealLog, Recipe, Settings } from '../types'
import { atTime, blocksOnDay } from './blocks'
import type { TimeBlock } from './types'

/** How long a meal you ate is shown as lasting. */
export const MEAL_MINUTES = 20

export interface MealSources {
  logs: MealLog[]
  batches: Batch[]
  recipes: Map<string, Pick<Recipe, 'title' | 'estMinutes'>>
  mealTimes?: Settings['mealTimes']
}

/**
 * Meals as timeline blocks, worked out from what you logged and from batch cooks you planned. They are read-only and are
 * never copied into the blocks table, so they cannot go out of step with the meal data.
 */
export function mealBlocksOn(isoDate: string, src: MealSources): TimeBlock[] {
  const eaten: TimeBlock[] = src.logs
    .filter((l) => l.at != null && !Number.isNaN(Date.parse(l.at)))
    .map((l) => ({
      id: `meal:log:${l.id}`,
      title: l.label ?? (l.recipeId ? src.recipes.get(l.recipeId)?.title : undefined) ?? 'Meal',
      kind: 'meal' as const,
      start: Date.parse(l.at!),
      durationMin: MEAL_MINUTES,
      done: true,
      source: 'meal' as const,
    }))
  const cooks: TimeBlock[] = src.batches
    .filter((b) => b.status === 'planned' && b.plannedFor)
    .map((b) => {
      const recipe = src.recipes.get(b.recipeId)
      return {
        id: `meal:batch:${b.id}`,
        title: `Cook ${recipe?.title ?? 'a batch'}`,
        kind: 'meal' as const,
        start: atTime(b.plannedFor!, src.mealTimes?.dinner ?? '18:30'),
        durationMin: recipe?.estMinutes ?? 60,
        source: 'meal' as const,
        href: '/cook',
      }
    })
  return blocksOnDay([...eaten, ...cooks], isoDate)
}
