import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, withDefaults } from '../db'
import { atTime } from '../time/blocks'
import type { Batch, Leftover, MealPlan, UsualMeal } from '../types'
import { ensureWeeklyBatches, setWeeklyBatch } from './weeklyBatch'
import { resolveMeals, shouldAskToChange, starterWeek, weekSessions, weeklyPortions, type MealContext } from './usualWeek'

const MON = '2026-12-21'
const times = { breakfast: '08:00', lunch: '12:30', dinner: '18:30', snack: '15:30' }
const recipe = (id: string, over = {}) => ({ id, title: id, estMinutes: 10, servingsPerMeal: 1, ...over })
const recipes = new Map(
  [recipe('Chili', { role: 'base', freezes: true, estMinutes: 60 }), recipe('Nachos', { role: 'remix', baseRecipeId: 'Chili', estMinutes: 5 }), recipe('Chili mac', { role: 'remix', baseRecipeId: 'Chili', estMinutes: 12 }), recipe('Toast', { role: 'plate' }), recipe('Dal', { role: 'base' })].map((r) => [r.id, r]),
) as MealContext['recipes']
const u = (id: string, choice: UsualMeal['choice'], backups: UsualMeal['backups'] = []): UsualMeal => ({ id, choice, backups })
const portion = (over: Partial<Leftover> = {}): Leftover => ({ id: 'p', recipeId: 'Chili', servingsLeft: 2, cookedOn: '2026-12-20', expiresOn: '2026-12-24', location: 'fridge', ...over })
const batch = (over: Partial<Batch> = {}): Batch => ({ id: 'weekly:2026-12-21', recipeId: 'Chili', portions: 3, coastDays: 7, plannedFor: MON, part: 'afternoon', status: 'planned', remixPlan: [], createdOn: MON, ...over })
const ctx = (over: Partial<MealContext> = {}): MealContext => ({ today: MON, usual: [], plans: [], portions: [], batches: [], recipes, logs: [], weekly: { recipeId: 'Chili', day: 0, part: 'afternoon' }, mealTimes: times, ...over })
const lunches = [1, 2, 3, 4].map((d) => u(`${d}:lunch`, { kind: 'batch' }, [{ kind: 'recipe', recipeId: 'Toast' }]))
const week = [MON, '2026-12-22', '2026-12-23', '2026-12-24']

describe('the usual week', () => {
  it('repeats on every such weekday', () => {
    const usual = [u('1:dinner', { kind: 'recipe', recipeId: 'Toast' })]
    expect(resolveMeals([MON, '2026-12-22', '2026-12-28'], ctx({ usual })).map((m) => [m.date, m.label])).toEqual([[MON, 'Toast'], ['2026-12-28', 'Toast']])
  })
  it('a swap changes one day only', () => {
    const usual = [u('1:dinner', { kind: 'recipe', recipeId: 'Toast' })]
    const plans: MealPlan[] = [{ id: `${MON}:dinner`, date: MON, slot: 'dinner', choice: { kind: 'text', text: 'Takeout' } }]
    expect(resolveMeals([MON, '2026-12-28'], ctx({ usual, plans })).map((m) => [m.label, m.source])).toEqual([['Takeout', 'swap'], ['Toast', 'usual']])
  })
  it('hands out batch portions in order, then falls back to the backup', () => {
    const got = resolveMeals(week, ctx({ usual: lunches, portions: [portion()] }))
    expect(got.map((m) => [m.label, m.source])).toEqual([['Chili', 'usual'], ['Chili', 'usual'], ['Toast', 'backup'], ['Toast', 'backup']])
  })
  it('counts on a cook that is still to come, but not before it, nor past what it makes', () => {
    const got = resolveMeals(week, ctx({ usual: lunches, batches: [batch({ portions: 2 })] }))
    expect(got.map((m) => m.source)).toEqual(['backup', 'usual', 'usual', 'backup'])
    expect(resolveMeals(week, ctx({ usual: lunches, batches: [batch({ status: 'dropped' })] })).every((m) => m.source === 'backup')).toBe(true)
  })
  it('uses the freezer for days the fridge will not last to, and says so', () => {
    const got = resolveMeals(['2026-12-24'], ctx({ usual: [lunches[3]], portions: [portion({ expiresOn: '2026-12-22' }), portion({ id: 'f', location: 'freezer', expiresOn: '2027-02-01' })] }))
    expect(got[0]).toMatchObject({ portion: { id: 'f' }, note: expect.stringMatching(/freezer/) })
  })
  it('changes every batch meal when the batch recipe changes', () => {
    const usual = [u('1:dinner', { kind: 'batch', remix: 0 })]
    const next = '2026-12-28'
    expect(resolveMeals([next], ctx({ usual }))[0].label).toBe('Nachos')
    expect(resolveMeals([next], ctx({ usual, weekly: { recipeId: 'Dal', day: 0, part: 'afternoon' } }))[0].label).toBe('Dal')
  })
  it('knows a meal logged from the kitchen was that meal, and does not ask about it', () => {
    const usual = [u('1:lunch', { kind: 'recipe', recipeId: 'Toast' }), u('1:dinner', { kind: 'recipe', recipeId: 'Toast' })]
    const logs = [{ id: 'l', at: new Date(atTime(MON, '13:10')).toISOString() }]
    expect(resolveMeals([MON], ctx({ usual, logs })).map((m) => m.status)).toEqual(['eaten', undefined])
  })
  it('asks about changing a meal only after three weeks of swaps, and not again soon', () => {
    const usual = [u('1:dinner', { kind: 'recipe', recipeId: 'Toast' })]
    const swap = (date: string): MealPlan => ({ id: `${date}:dinner`, date, slot: 'dinner', choice: { kind: 'text', text: 'Pizza' } })
    const plans = [swap(MON), swap('2026-12-14')]
    expect(shouldAskToChange(MON, 'dinner', usual, plans)).toBeNull()
    plans.push(swap('2026-12-07'))
    expect(shouldAskToChange(MON, 'dinner', usual, plans)).toEqual({ kind: 'text', text: 'Pizza' })
    expect(shouldAskToChange(MON, 'dinner', [{ ...usual[0], askedOn: '2026-12-14' }], plans)).toBeNull()
  })
})

describe('the weekly cook', () => {
  beforeEach(() => Promise.all([db.batches.clear(), db.usualMeals.clear(), db.mealPlans.clear(), db.settings.put(withDefaults(null))]))
  it('makes enough for the batch meals until the next one', () => {
    const c = ctx({ usual: [...lunches, u('0:lunch', { kind: 'batch' }), u('0:dinner', { kind: 'batch' })] })
    // Sunday dinner, four weekday lunches, and the lunch before next Sunday's cook
    expect(weeklyPortions('2026-12-27', c)).toBe(6)
  })
  it('is made once however often it runs, follows the plan, and is not brought back when dropped', async () => {
    await db.usualMeals.bulkPut(lunches)
    await setWeeklyBatch({ recipeId: 'Chili', day: 0, part: 'afternoon' }, MON, times)
    await Promise.all([ensureWeeklyBatches(MON, times), ensureWeeklyBatches(MON, times)])
    expect(await db.batches.toArray()).toMatchObject([{ id: 'weekly:2026-12-21', plannedFor: '2026-12-27', portions: 4, status: 'planned' }])
    await db.usualMeals.put(u('5:lunch', { kind: 'batch' }))
    await ensureWeeklyBatches(MON, times)
    expect((await db.batches.toArray())[0].portions).toBe(5)
    await db.batches.update('weekly:2026-12-21', { status: 'dropped' })
    await ensureWeeklyBatches(MON, times)
    expect(await db.batches.toArray()).toMatchObject([{ status: 'dropped' }])
  })
  it('changing the recipe changes the cook ahead, and stopping it takes it off', async () => {
    await setWeeklyBatch({ recipeId: 'Chili', day: 0, part: 'afternoon' }, MON, times)
    await setWeeklyBatch({ recipeId: 'Dal', day: 3, part: 'evening' }, MON, times)
    expect(await db.batches.toArray()).toMatchObject([{ recipeId: 'Dal', plannedFor: '2026-12-23', part: 'evening' }])
    await setWeeklyBatch(undefined, MON, times)
    expect(await db.batches.count()).toBe(0)
  })
})

it('shops for the cook and for what is made on the day, but not for portions already there', () => {
  const usual = [u('1:lunch', { kind: 'batch', remix: 0 }), u('1:dinner', { kind: 'recipe', recipeId: 'Toast' }), u('2:lunch', { kind: 'batch' }), u('3:lunch', { kind: 'text', text: 'Takeout' })]
  const c = ctx({ usual, portions: [portion()], batches: [batch({ plannedFor: '2026-12-23' })] })
  expect(weekSessions(resolveMeals(week, c), c).map((s) => [s.recipeId, s.cookOn, s.servings])).toEqual([['Chili', '2026-12-23', 3], ['Nachos', MON, 1], ['Toast', MON, 1]])
})

it('the starter week fills every meal, with backups that differ from it', () => {
  const rows = starterWeek(['lunch', 'dinner'], [{ id: 'a' }, { id: 'b' }, { id: 'c' }])
  expect(rows).toHaveLength(14)
  expect(rows.filter((r) => r.choice.kind === 'batch').length).toBe(8)
  for (const r of rows) for (const b of r.backups) expect(b).not.toEqual(r.choice)
})
