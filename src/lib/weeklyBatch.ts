import { db } from '../db'
import type { MealSlot, Settings } from '../types'
import { isWeekly, weeklyBatchRows } from './usualWeek'

/** Makes the weekly cook's row for the coming days. Safe to run any number of times, on any number of screens. */
export async function ensureWeeklyBatches(today: string, mealTimes: Record<MealSlot, string>): Promise<void> {
  await db.transaction('rw', [db.settings, db.batches, db.usualMeals, db.mealPlans], async () => {
    const settings = await db.settings.get('settings')
    if (!settings?.weeklyBatch) return
    const [usual, plans, batches] = await Promise.all([db.usualMeals.toArray(), db.mealPlans.where('date').aboveOrEqual(today).toArray(), db.batches.toArray()])
    await db.batches.bulkPut(weeklyBatchRows(today, { usual, plans, weekly: settings.weeklyBatch, mealTimes, dayHours: settings.dayHours }, batches))
  })
}

/** Sets, changes or stops the weekly cook. Cooks still ahead are made again to match; one already cooked stays. */
export async function setWeeklyBatch(weekly: Settings['weeklyBatch'], today: string, mealTimes: Record<MealSlot, string>): Promise<void> {
  await db.transaction('rw', db.settings, db.batches, async () => {
    await db.settings.update('settings', { weeklyBatch: weekly })
    const ahead = await db.batches.filter((b) => isWeekly(b.id) && b.status === 'planned').toArray()
    await db.batches.bulkDelete(ahead.map((b) => b.id))
  })
  await ensureWeeklyBatches(today, mealTimes)
}
