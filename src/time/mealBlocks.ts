import type { MealLog, Recipe } from '../types'
import { blocksOnDay } from './blocks'
import type { TimeBlock } from './types'

/** How long a meal is shown as lasting. */
export const MEAL_MINUTES = 20

/**
 * Meals you ate as timeline blocks. They are read-only and never copied into the blocks table, so they cannot go out of
 * step with the meal data.
 */
export function eatenBlocks(isoDate: string, logs: MealLog[], recipes: Map<string, Pick<Recipe, 'title'>>): TimeBlock[] {
  return blocksOnDay(
    logs
      .filter((l) => l.at != null && !Number.isNaN(Date.parse(l.at)))
      .map((l) => ({
        id: `meal:log:${l.id}`,
        title: l.label ?? (l.recipeId ? recipes.get(l.recipeId)?.title : undefined) ?? 'Meal',
        kind: 'meal' as const,
        start: Date.parse(l.at!),
        durationMin: MEAL_MINUTES,
        done: true,
        source: 'meal' as const,
      })),
    isoDate,
  )
}
