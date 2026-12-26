// How the plan has been going, in plain numbers. No scores and nothing counted as a failure.
import { addDays, daysBetween } from '../../src/lib/expiry'
import { resolveMeals } from '../../src/lib/usualWeek'
import { isoDateOf } from '../../src/time/blocks'
import { buildDays, unfinished, type DayData } from '../../src/time/buildDay'
import { actualMinutes, insights as durations } from '../../src/time/durations'
import { isDueOn, isPlaced } from '../../src/time/routines'
import { DEFAULT_DAY_HOURS, partOf } from '../../src/time/schedule'
import { WEEKDAYS, dayOfWeek, load } from './view'

const tally = <K extends string>(keys: K[]) => {
  const out: Partial<Record<K, number>> = {}
  for (const k of keys) out[k] = (out[k] ?? 0) + 1
  return out
}
const round = (n: number) => Math.round(n)

export function planInsights(data: DayData, now: number, daysBack: number) {
  const today = isoDateOf(now)
  const from = addDays(today, -daysBack)
  const past = Array.from({ length: daysBack }, (_, i) => addDays(from, i))
  const inRange = data.blocks.filter((b) => isoDateOf(b.start) >= from && isoDateOf(b.start) <= today)
  const done = inRange.filter((b) => b.done && b.source === 'local')
  const tasks = done.filter((b) => b.kind === 'task')
  const at = (b: (typeof done)[number]) => b.actualStart ?? b.start

  const spent: Record<string, number> = {}
  for (const b of done) spent[b.kind] = (spent[b.kind] ?? 0) + (actualMinutes(b) ?? b.durationMin)

  const meals = resolveMeals([...past, today], {
    today, recipes: new Map(data.recipes.map((r) => [r.id, r])), usual: data.usual, plans: data.plans, portions: data.portions, batches: data.batches, logs: data.logs,
    weekly: data.settings.weeklyBatch, mealTimes: data.settings.mealTimes, dayHours: data.settings.dayHours,
  }).filter((m) => m.at <= now)
  const swaps = tally(meals.filter((m) => m.source === 'swap').map((m) => `${dayOfWeek(m.date)} ${m.slot} to ${m.label}`))

  const next = Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const ahead = buildDays(next, data, now)
  const left = unfinished(data, now)
  const old = [...left.tasks.map((t) => ({ title: t.title, since: t.date! })), ...left.blocks.map((b) => ({ title: b.title, since: isoDateOf(b.start) }))].sort((a, b) => a.since.localeCompare(b.since))

  return {
    from,
    to: today,
    note: data.blocks.length === 0 ? 'Nothing has been started or finished in the planner yet, so there is little to go on.' : undefined,
    done: {
      tasks: tasks.length,
      byWeekday: Object.fromEntries(WEEKDAYS.map((d) => [d, tasks.filter((b) => dayOfWeek(isoDateOf(at(b))) === d).length])),
      byPartOfDay: tally(tasks.map((b) => partOf(b.actualEnd ?? at(b), data.settings.dayHours ?? DEFAULT_DAY_HOURS))),
      minutesByType: Object.fromEntries(Object.entries(spent).map(([k, v]) => [k, round(v)])),
      latest: [...tasks].sort((a, b) => b.start - a.start).slice(0, 15).map((b) => ({ date: isoDateOf(b.start), title: b.title })),
    },
    howLongThingsTake: durations(data.blocks).slice(0, 20),
    routines: data.routines
      .filter((r) => r.active && isPlaced(r))
      .map((r) => {
        const due = past.filter((d) => d >= r.anchor && isDueOn(r, d)).length
        const mine = inRange.filter((b) => b.routineId === r.id && isoDateOf(b.start) < today)
        return { id: r.id, title: r.title, daysDue: due, tickedOff: mine.filter((b) => b.done).length }
      }),
    meals: {
      planned: meals.length,
      eaten: meals.filter((m) => m.status === 'eaten').length,
      skipped: meals.filter((m) => m.status === 'skipped').length,
      notAnswered: meals.filter((m) => !m.status).length,
      commonSwaps: Object.entries(swaps).sort((a, b) => b[1]! - a[1]!).slice(0, 8).map(([what, times]) => ({ what, times })),
    },
    waiting: {
      fromEarlierDays: old.slice(0, 20).map((x) => ({ ...x, days: daysBetween(x.since, today) })),
      withNoDay: data.tasks.filter((t) => t.status === 'open' && !t.date).length,
    },
    nextSevenDays: ahead.map((d) => ({ date: d.date, weekday: dayOfWeek(d.date), ...load(d, data.settings, now), doesNotFit: d.overflow.map((o) => o.title) })),
  }
}
