import { db } from '../db'
import { MINUTE, atTime } from '../time/blocks'
import { DEFAULT_DAY_HOURS, partWindow, weekStart, weekdayOf } from '../time/schedule'
import type { DayHours } from '../time/types'
import type { Batch, Leftover, MealChoice, MealLog, MealPlan, MealSlot, Recipe, Settings, UsualMeal } from '../types'
import { MIN_BATCH } from './batch'
import type { CookSession } from './plan'
import { addDays } from './expiry'
import { SLOT_ORDER } from './plan'
import { eatFirst, portionName, where } from './portions'

/** A planned meal counts as low effort at this many minutes or fewer. */
export const LOW_EFFORT_MINUTES = 10
export const SLOT_LABEL: Record<MealSlot, string> = { breakfast: 'Breakfast', lunch: 'Lunch', dinner: 'Dinner', snack: 'Snack' }
export const usualId = (day: number, slot: MealSlot) => `${day}:${slot}`
export const mealId = (date: string, slot: MealSlot) => `${date}:${slot}`
/** One weekly cook has one id in a given week, so it is made once however many screens make it. */
export const weeklyBatchId = (date: string) => `weekly:${weekStart(date)}`
const isWeekly = (id?: string) => !!id?.startsWith('weekly:')

type R = Pick<Recipe, 'id' | 'title' | 'estMinutes' | 'role' | 'baseRecipeId' | 'servingsPerMeal' | 'keepsDays' | 'freezes'>

export interface MealContext {
  today: string
  usual: UsualMeal[]
  plans: MealPlan[]
  portions: Leftover[]
  batches: Batch[]
  recipes: Map<string, R>
  logs: Pick<MealLog, 'id' | 'at'>[]
  weekly?: Settings['weeklyBatch']
  mealTimes: Record<MealSlot, string>
  dayHours?: DayHours
}

export interface PlannedMeal {
  id: string
  date: string
  slot: MealSlot
  /** When it is due (ms). */
  at: number
  /** What it comes to: the swap, the usual, or a backup when the usual has nothing to eat. */
  choice: MealChoice
  label: string
  note?: string
  /** `backup`: the batch portion it counted on is not there. */
  source: 'usual' | 'swap' | 'backup'
  status?: 'eaten' | 'skipped'
  /** The recipe to make, or the one the portion was cooked from. */
  recipeId?: string
  portion?: Leftover
  logId?: string
}

/** The quick ways to eat a base, fastest first, so "the first way" means the same thing everywhere. */
export function remixesFor(baseId: string, recipes: Iterable<R>): R[] {
  return [...recipes].filter((r) => r.role === 'remix' && r.baseRecipeId === baseId).sort((a, b) => a.estMinutes - b.estMinutes || a.title.localeCompare(b.title))
}

const wayOfEating = (baseId: string, n: number | undefined, recipes: Map<string, R>): R | undefined => {
  if (n == null) return undefined
  const ways = remixesFor(baseId, recipes.values())
  return ways.length ? ways[n % ways.length] : undefined
}

export function choiceLabel(c: MealChoice, ctx: Pick<MealContext, 'recipes' | 'weekly'>): string {
  switch (c.kind) {
    case 'text':
      return c.text
    case 'flexible':
      return 'Decide on the day'
    case 'recipe':
      return ctx.recipes.get(c.recipeId)?.title ?? 'A recipe that is gone'
    case 'batch': {
      if (!ctx.weekly) return 'A batch portion'
      return (wayOfEating(ctx.weekly.recipeId, c.remix, ctx.recipes) ?? ctx.recipes.get(ctx.weekly.recipeId))?.title ?? 'A batch portion'
    }
  }
}

interface Cook {
  date: string
  at: number
  left: number
}

/** The cooks still to come up to a date. One with no saved row yet is assumed to be going ahead. */
function cooksUntil(ctx: MealContext, last: string): Cook[] {
  const hours = ctx.dayHours ?? DEFAULT_DAY_HOURS
  const row = new Map(ctx.batches.map((b) => [b.id, b]))
  // food counts as ready once its part of the day is over: when in it the cook happens is not known yet
  const at = (date: string, part: Batch['part']) => partWindow(date, part ?? 'afternoon', hours).end
  const out: Cook[] = ctx.batches
    .filter((b) => b.status === 'planned' && b.plannedFor && b.plannedFor >= ctx.today && (isWeekly(b.id) || b.recipeId === ctx.weekly?.recipeId))
    .map((b) => ({ date: b.plannedFor!, at: at(b.plannedFor!, b.part), left: b.portions }))
  if (ctx.weekly) {
    for (let d = ctx.today; d <= last; d = addDays(d, 1)) {
      if (weekdayOf(d) === ctx.weekly.day && !row.has(weeklyBatchId(d))) out.push({ date: d, at: at(d, ctx.weekly.part), left: Infinity })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

/**
 * The planned meals of some days, in order: the usual week, changed by any swaps. Portions are handed out in order from
 * today, so a batch meal knows whether there will be anything to eat; when there will not, its first backup steps in.
 */
export function resolveMeals(dates: string[], ctx: MealContext): PlannedMeal[] {
  const want = new Set(dates)
  const last = [...dates].sort().at(-1)
  if (!last) return []
  const all = new Set(dates)
  for (let d = ctx.today; d <= last; d = addDays(d, 1)) all.add(d) // the days between use portions too
  const usual = new Map(ctx.usual.map((u) => [u.id, u]))
  const plans = new Map(ctx.plans.map((p) => [p.id, p]))
  const logs = new Map(ctx.logs.map((l) => [l.id, l]))
  const linked = new Set(ctx.plans.map((p) => p.logId).filter(Boolean))
  const loose = ctx.logs.filter((l) => l.at && !linked.has(l.id)).map((l) => ({ id: l.id, at: Date.parse(l.at!) }))

  const units = eatFirst(ctx.portions.filter((p) => p.expiresOn >= ctx.today)).map((p) => ({ p, left: Math.floor(p.servingsLeft), weekly: isWeekly(p.batchId) || (p.recipeId != null && p.recipeId === ctx.weekly?.recipeId) }))
  const cooks = cooksUntil(ctx, last)
  const out: PlannedMeal[] = []

  for (const date of [...all].sort()) {
    const slots = SLOT_ORDER.map((slot) => ({ slot, at: atTime(date, ctx.mealTimes[slot]) })).sort((a, b) => a.at - b.at)
    for (const { slot, at } of slots) {
      const id = mealId(date, slot)
      const u = usual.get(usualId(weekdayOf(date), slot))
      const plan = plans.get(id)
      const first = plan?.choice ?? u?.choice
      if (!first) continue
      let status = plan?.status === 'eaten' && plan.logId && !logs.has(plan.logId) ? undefined : plan?.status
      let logId = plan?.logId
      if (!status) {
        // something you logged from the kitchen around this meal was this meal
        const i = loose.findIndex((l) => l.at >= at - 120 * MINUTE && l.at <= at + 150 * MINUTE)
        if (i >= 0) {
          status = 'eaten'
          logId = loose.splice(i, 1)[0].id
        }
      }
      const base = { id, date, slot, at: plan?.snoozedUntil && plan.snoozedUntil > at ? plan.snoozedUntil : at, status, logId }

      const settle = (choice: MealChoice): Pick<PlannedMeal, 'choice' | 'label' | 'note' | 'recipeId' | 'portion'> | null => {
        if (choice.kind === 'recipe') {
          // already cooked: eat that rather than make it again
          const ready = !status && date >= ctx.today ? units.find((x) => x.left > 0 && x.p.recipeId === choice.recipeId && x.p.expiresOn >= date) : undefined
          if (ready) ready.left--
          return { choice, label: choiceLabel(choice, ctx), recipeId: choice.recipeId, ...(ready ? { portion: ready.p } : {}) }
        }
        if (choice.kind !== 'batch') return { choice, label: choiceLabel(choice, ctx) }
        if (status || date < ctx.today) return { choice, label: choiceLabel(choice, ctx) } // it is over: nothing to hand out
        const unit = units.find((x) => x.weekly && x.left > 0 && x.p.expiresOn >= date)
        if (unit) {
          unit.left--
          const way = unit.p.recipeId ? wayOfEating(unit.p.recipeId, choice.remix, ctx.recipes) : undefined
          return { choice, label: way?.title ?? portionName(unit.p, ctx.recipes), recipeId: way?.id ?? unit.p.recipeId, portion: unit.p, note: where(unit.p) === 'freezer' ? 'In the freezer: take it out' : undefined }
        }
        const cook = cooks.filter((c) => c.left > 0 && c.at <= at).at(-1)
        if (!cook) return null
        cook.left--
        return { choice, label: choiceLabel(choice, ctx), note: 'From the batch cook' }
      }
      const got = settle(first)
      if (got) {
        out.push({ ...base, ...got, source: plan?.choice ? 'swap' : 'usual' })
        continue
      }
      const backup = u?.backups.map(settle).find((x) => x != null)
      out.push({ ...base, ...(backup ?? { choice: { kind: 'flexible' }, label: 'Something easy' }), note: 'Instead of a batch portion', source: 'backup' })
    }
  }
  return out.filter((m) => want.has(m.date))
}

/** How many portions the cook on `date` should make: the batch meals from then until the next one. */
export function weeklyPortions(date: string, ctx: Pick<MealContext, 'usual' | 'plans' | 'weekly' | 'mealTimes' | 'dayHours'>): number {
  if (!ctx.weekly) return 0
  const readyAt = (d: string) => partWindow(d, ctx.weekly!.part, ctx.dayHours).end
  const usual = new Map(ctx.usual.map((u) => [u.id, u]))
  const plans = new Map(ctx.plans.map((p) => [p.id, p]))
  let n = 0
  for (let i = 0; i <= 7; i++) {
    const d = addDays(date, i)
    for (const slot of SLOT_ORDER) {
      const at = atTime(d, ctx.mealTimes[slot])
      if ((i === 0 && at < readyAt(d)) || (i === 7 && at >= readyAt(d))) continue
      const plan = plans.get(mealId(d, slot))
      if (plan?.status === 'skipped') continue
      if ((plan?.choice ?? usual.get(usualId(weekdayOf(d), slot))?.choice)?.kind === 'batch') n++
    }
  }
  return Math.max(MIN_BATCH, n)
}

/** Makes the weekly cook's row for the coming days. Safe to run any number of times, on any number of screens. */
export async function ensureWeeklyBatches(today: string, mealTimes: Record<MealSlot, string>): Promise<void> {
  await db.transaction('rw', [db.settings, db.batches, db.usualMeals, db.mealPlans], async () => {
    const settings = await db.settings.get('settings')
    const weekly = settings?.weeklyBatch
    if (!weekly) return
    const [usual, plans] = await Promise.all([db.usualMeals.toArray(), db.mealPlans.where('date').aboveOrEqual(today).toArray()])
    for (let i = 0; i < 8; i++) {
      const date = addDays(today, i)
      if (weekdayOf(date) !== weekly.day) continue
      const id = weeklyBatchId(date)
      const portions = weeklyPortions(date, { usual, plans, weekly, mealTimes, dayHours: settings?.dayHours })
      const row = await db.batches.get(id)
      if (!row) await db.batches.add({ id, recipeId: weekly.recipeId, portions, coastDays: 7, plannedFor: date, part: weekly.part, status: 'planned', remixPlan: [], createdOn: today })
      else if (row.status === 'planned' && row.portions !== portions) await db.batches.update(id, { portions })
    }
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

const same = (a?: MealChoice, b?: MealChoice) => JSON.stringify(a) === JSON.stringify(b)

/**
 * A meal swapped away from its usual three weeks running, which has not been asked about since. The answer to offer is the
 * latest swap.
 */
export function shouldAskToChange(date: string, slot: MealSlot, usual: UsualMeal[], plans: MealPlan[]): MealChoice | null {
  const u = usual.find((x) => x.id === usualId(weekdayOf(date), slot))
  if (!u || (u.askedOn && u.askedOn > addDays(date, -21))) return null
  const swaps = [0, -7, -14].map((n) => plans.find((p) => p.id === mealId(addDays(date, n), slot))?.choice)
  return swaps.every((c) => c && !same(c, u.choice)) ? swaps[0]! : null
}

/** A first usual week to start from: one easy batch does most of it, with no-cook plates in between. */
export function starterWeek(slots: MealSlot[], plates: Pick<Recipe, 'id'>[]): UsualMeal[] {
  const plate = (n: number): MealChoice => (plates.length ? { kind: 'recipe', recipeId: plates[n % plates.length].id } : { kind: 'flexible' })
  const out: UsualMeal[] = []
  for (let day = 0; day < 7; day++) {
    for (const slot of slots) {
      const weekend = day === 0 || day === 6
      const choice: MealChoice =
        slot === 'lunch' && !weekend ? { kind: 'batch', ...(day % 2 === 0 ? { remix: 0 } : {}) }
        : slot === 'dinner' && [1, 3, 5].includes(day) ? { kind: 'batch', remix: 1 }
        : slot === 'dinner' && day === 6 ? { kind: 'text', text: 'Takeout or a freezer meal' }
        : plate(day + SLOT_ORDER.indexOf(slot) * 2)
      const n = day + SLOT_ORDER.indexOf(slot) * 2 // lunch and dinner on one day fall back to different things
      const backups = [plate(n + 1), plate(n + 2)].filter((b, i, all) => !same(b, choice) && all.findIndex((x) => same(x, b)) === i)
      out.push({ id: usualId(day, slot), choice, backups })
    }
  }
  return out
}

/**
 * What the coming meals need buying for: the cooks themselves, and anything made on the day. Meals that already have a
 * cooked portion need nothing more than their extras.
 */
export function weekSessions(meals: PlannedMeal[], ctx: Pick<MealContext, 'recipes' | 'batches' | 'weekly' | 'today'>): CookSession[] {
  const last = meals.map((m) => m.date).sort().at(-1) ?? ctx.today
  const out: CookSession[] = ctx.batches
    .filter((b) => b.status === 'planned' && b.plannedFor && b.plannedFor >= ctx.today && b.plannedFor <= last)
    .map((b) => ({ recipeId: b.recipeId, cookOn: b.plannedFor!, servings: b.portions, entries: [] }))
  for (const m of meals) {
    if (m.status || m.date < ctx.today) continue
    // a portion eaten in a quick way needs that way's extras, whether it is cooked yet or not
    const way = m.choice.kind === 'batch' && ctx.weekly ? wayOfEating(m.portion?.recipeId ?? ctx.weekly.recipeId, m.choice.remix, ctx.recipes) : undefined
    const id = way?.id ?? (m.choice.kind === 'recipe' && !m.portion ? m.choice.recipeId : undefined)
    const r = id ? ctx.recipes.get(id) : undefined
    if (r) out.push({ recipeId: r.id, cookOn: m.date, servings: r.servingsPerMeal || 1, entries: [{ slot: m.slot }] })
  }
  return out
}
