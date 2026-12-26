import type { ResolvedSettings } from '../lib/settings'
import { addDays } from '../lib/expiry'
import { resolveMeals, type PlannedMeal } from '../lib/usualWeek'
import type { Batch, Leftover, MealLog, MealPlan, Recipe, UsualMeal } from '../types'
import { MINUTE, blocksOnDay, currentBlock, dayBounds, endOf, isoDateOf, nextBlock, sortBlocks } from './blocks'
import { lastDuration, suggestedDuration, transitionEstimate } from './durations'
import { mergeCalendar } from './googleEvents'
import { MEAL_MINUTES, eatenBlocks } from './mealBlocks'
import { isDueOn, isPlaced, routineBlock, routineBlockId } from './routines'
import { DEFAULT_DAY_HOURS, schedule, weekStart, type Unplaced } from './schedule'
import type { LooseTask, Routine, TimeBlock } from './types'
import { resolveWorkHours, workWindow } from './workHours'

/** Everything a day is worked out from. */
export interface DayData {
  blocks: TimeBlock[]
  tasks: LooseTask[]
  routines: Routine[]
  /** The most recent blocks, for how long things take. */
  history: TimeBlock[]
  usual: UsualMeal[]
  plans: MealPlan[]
  portions: Leftover[]
  batches: Batch[]
  recipes: Recipe[]
  logs: MealLog[]
  settings: ResolvedSettings
  calendar: TimeBlock[]
}

export interface Day {
  date: string
  /** Everything on the day, earliest first. */
  blocks: TimeBlock[]
  /** Things for this day that no longer fit in it. */
  overflow: Unplaced[]
  meals: PlannedMeal[]
  current?: TimeBlock
  next?: TimeBlock
}

export const DEFAULT_TASK_MINUTES = 30
/** A task's length: what you said, or what it usually takes, or half an hour. */
export const taskMinutes = (t: Pick<LooseTask, 'title' | 'durationMin' | 'routineId'>, history: TimeBlock[]) =>
  t.durationMin ?? suggestedDuration(t.title, history, t.routineId)?.minutes ?? lastDuration(t.title, history) ?? DEFAULT_TASK_MINUTES

const asUnplaced = (t: LooseTask, history: TimeBlock[]): Unplaced => ({
  id: t.id, title: t.title, kind: t.kind, durationMin: taskMinutes(t, history), source: 'local', part: t.part, okAtWork: t.okAtWork, important: t.important, prepMin: t.prepMin, routineId: t.routineId, order: t.order,
})

export function buildDays(dates: string[], data: DayData, now: number): Day[] {
  const today = isoDateOf(now)
  const { settings } = data
  const hours = settings.dayHours ?? DEFAULT_DAY_HOURS
  const recipes = new Map(data.recipes.map((r) => [r.id, r]))
  const meals = resolveMeals(dates, {
    today, recipes, usual: data.usual, plans: data.plans, portions: data.portions, batches: data.batches, logs: data.logs,
    weekly: settings.weeklyBatch, mealTimes: settings.mealTimes, dayHours: hours,
  })
  const bufferMin = transitionEstimate(data.history)
  const storedIds = new Set(data.blocks.map((b) => b.id))
  const taskIds = new Set(data.tasks.map((t) => t.id))

  return dates.map((date) => {
    const mine = meals.filter((m) => m.date === date)
    const linked = new Set(mine.map((m) => m.logId).filter(Boolean))
    // the old planner saved plain "Lunch" blocks: the planned meal takes their place
    const plannedSlots = new Set(mine.map((m) => m.slot as string))
    const local = blocksOnDay(data.blocks, date).filter((b) => !(b.kind === 'meal' && b.source === 'local' && !b.done && plannedSlots.has(b.title.toLowerCase())))

    const mealBlocks: TimeBlock[] = mine
      .filter((m) => m.status !== 'skipped')
      .map((m) => ({ id: `mealplan:${m.id}`, title: m.label, kind: 'meal', start: m.at, durationMin: MEAL_MINUTES, source: 'meal', done: m.status === 'eaten', mealKey: m.id }))
    const work = workWindow(date, resolveWorkHours(settings.workHours))
    const where = settings.workLocations?.[date] ?? work?.location
    const workBlock: TimeBlock[] = work
      ? [{ id: `work:${date}`, title: 'Work', kind: 'event', start: work.start, durationMin: (work.end - work.start) / MINUTE, source: 'work', location: where, ...(where !== 'remote' && settings.commuteMin ? { prepMin: settings.commuteMin } : {}) }]
      : []

    const dueRoutines = data.routines.filter((r) => isPlaced(r) && isDueOn(r, date) && !storedIds.has(routineBlockId(r.id, date)) && !taskIds.has(routineBlockId(r.id, date)))
    const fixed = [
      ...mergeCalendar(local, blocksOnDay(data.calendar, date)),
      ...dueRoutines.filter((r) => r.time).map((r) => routineBlock(r, date)),
      ...mealBlocks,
      ...eatenBlocks(date, data.logs.filter((l) => !linked.has(l.id)), recipes),
      ...workBlock,
    ]

    const items: Unplaced[] =
      date < today
        ? []
        : [
            ...data.tasks.filter((t) => t.status === 'open' && t.date === date && !storedIds.has(t.id)).map((t) => asUnplaced(t, data.history)),
            ...dueRoutines
              .filter((r) => !r.time)
              .map((r) => asUnplaced({ id: routineBlockId(r.id, date), title: r.title, kind: r.kind, date, part: r.part, durationMin: r.durationMin, important: r.important, routineId: r.id, status: 'open', order: 0 }, data.history)),
            ...data.batches
              .filter((b) => b.status === 'planned' && b.plannedFor === date)
              .map((b): Unplaced => ({
                id: `meal:batch:${b.id}`, title: `Cook ${recipes.get(b.recipeId)?.title ?? 'a batch'}`, kind: 'meal', durationMin: recipes.get(b.recipeId)?.estMinutes ?? 60, source: 'meal',
                part: b.part ?? 'afternoon', batchId: b.id, href: `/cook/batch/${b.id}/cook`, important: true, order: 1,
              })),
          ]
    const { placed, overflow } = schedule({ date, now, fixed, items, hours, bufferMin })
    const blocks = sortBlocks([...fixed, ...placed]).filter((b) => !b.skipped)
    const current = currentBlock(blocks, now)
    return { date, blocks, overflow, meals: mine, current, next: nextBlock(blocks, now, current) }
  })
}

export interface Leftovers {
  /** Loose tasks from days gone by. */
  tasks: LooseTask[]
  /** Pinned tasks whose time went by, not started and not done. */
  blocks: TimeBlock[]
}

/** What did not get done and still could be. Routines and appointments are not carried: their moment has gone. */
export function unfinished(data: Pick<DayData, 'tasks' | 'blocks'>, now: number, days = 14): Leftovers {
  const today = isoDateOf(now)
  const oldest = dayBounds(addDays(today, -days)).start
  const ids = new Set(data.blocks.map((b) => b.id))
  return {
    tasks: data.tasks.filter((t) => t.status === 'open' && t.date && t.date < today && !t.routineId && !ids.has(t.id)),
    blocks: data.blocks.filter((b) => b.source === 'local' && b.kind === 'task' && !b.done && !b.skipped && b.actualStart == null && !b.routineId && endOf(b) < now && b.start >= oldest),
  }
}

/** Tasks for a week with no day yet. This week also holds the ones earlier weeks did not get to. */
export function weekTray(tasks: LooseTask[], monday: string, today: string): LooseTask[] {
  const current = monday === weekStart(today)
  return tasks.filter((t) => t.status === 'open' && !t.date && t.week && (t.week === monday || (current && t.week < monday))).sort((a, b) => a.order - b.order)
}
