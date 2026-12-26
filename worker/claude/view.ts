// The plan as Claude reads it. The day is put together by the app's own code, so the times are the ones on your screens.
import { withDefaults, type ResolvedSettings } from '../../src/lib/settings'
import { addDays } from '../../src/lib/expiry'
import { SLOT_LABEL } from '../../src/lib/usualWeek'
import { MINUTE, atTime, endOf, hhmm, isoDateOf } from '../../src/time/blocks'
import { buildDays, taskMinutes, unfinished, weekTray, type Day, type DayData } from '../../src/time/buildDay'
import { CalendarClient, eventToBlock } from '../../src/time/googleEvents'
import { DEFAULT_DAY_HOURS, weekStart } from '../../src/time/schedule'
import type { TimeBlock } from '../../src/time/types'
import type { FetchFn, Planner } from './cloud'
import { fromWall, toWall } from './zone'

export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
export const dayOfWeek = (date: string) => WEEKDAYS[new Date(`${date}T12:00:00Z`).getUTCDay()]

export const readSettings = async (p: Planner): Promise<ResolvedSettings> => withDefaults((await p.get('settings', 'settings')) ?? null)

/** Your Google Calendar for some days, when it is connected in the app. */
async function calendarBlocks(p: Planner, settings: ResolvedSettings, dates: string[], fetchFn: FetchFn): Promise<{ blocks: TimeBlock[]; state: 'not connected' | 'ok' | 'could not be reached' }> {
  if (!settings.calendar) return { blocks: [], state: 'not connected' }
  try {
    const client = new CalendarClient(settings.calendar, fetchFn as typeof fetch)
    const { events } = await client.list({ from: fromWall(atTime(dates[0], '00:00'), p.tz), to: fromWall(atTime(addDays(dates.at(-1)!, 1), '00:00'), p.tz) })
    const blocks = events.map(eventToBlock).filter((b): b is TimeBlock => b != null)
    return { blocks: blocks.map((b) => (b.allDay ? b : { ...b, start: toWall(b.start, p.tz) })), state: 'ok' }
  } catch {
    return { blocks: [], state: 'could not be reached' }
  }
}

export async function dayData(p: Planner, dates: string[], fetchFn: FetchFn): Promise<{ data: DayData; calendar: string }> {
  const [blocks, tasks, routines, usual, plans, portions, batches, recipes, logs, settings] = await Promise.all([
    p.all('blocks'), p.all('tasks'), p.all('routines'), p.all('usualMeals'), p.all('mealPlans'), p.all('leftovers'), p.all('batches'), p.all('recipes'), p.all('mealLogs'), readSettings(p),
  ])
  const cal = await calendarBlocks(p, settings, dates, fetchFn)
  // the same "recent blocks" the app looks at for how long things take
  const history = [...blocks].sort((a, b) => b.start - a.start).slice(0, HISTORY)
  return { data: { blocks, tasks, routines, history, usual, plans, portions, batches, recipes, logs, settings, calendar: cal.blocks }, calendar: cal.state }
}
const HISTORY = 500

/** How full a day is, inside its waking hours: from now on when it is today. */
export function load(day: Day, settings: ResolvedSettings, now: number) {
  const hours = settings.dayHours ?? DEFAULT_DAY_HOURS
  const from = Math.max(atTime(day.date, hours.morning), day.date === isoDateOf(now) ? now : 0)
  const to = atTime(day.date, hours.end)
  const busy = day.blocks.filter((b) => !b.allDay && !b.done && b.kind !== 'free').map((b) => ({ start: Math.max(b.start, from), end: Math.min(endOf(b), to) })).filter((s) => s.end > s.start).sort((a, b) => a.start - b.start)
  let at = from
  let free = 0
  let longest = 0
  for (const s of [...busy, { start: to, end: to }]) {
    const gap = Math.max(0, s.start - at)
    free += gap
    longest = Math.max(longest, gap)
    at = Math.max(at, s.end)
  }
  const sum = (f: (b: TimeBlock) => boolean) => day.blocks.filter((b) => !b.allDay && !b.done && f(b)).reduce((n, b) => n + b.durationMin, 0)
  return {
    workMin: sum((b) => b.source === 'work'),
    appointmentsMin: sum((b) => b.kind === 'event' && b.source !== 'work'),
    tasksMin: sum((b) => b.kind === 'task' || b.kind === 'routine'),
    freeMin: Math.round(free / MINUTE),
    longestGapMin: Math.round(longest / MINUTE),
  }
}

/** Only what is set, so the answer stays short. */
const tidy = <T extends object>(o: T): Partial<T> => Object.fromEntries(Object.entries(o).filter(([, v]) => v != null && v !== false && v !== '')) as Partial<T>

export function viewDay(day: Day, data: DayData, now: number) {
  const meals = new Map(day.meals.map((m) => [m.id, m]))
  return {
    date: day.date,
    weekday: dayOfWeek(day.date),
    items: day.blocks.map((b) => {
      const m = b.mealKey ? meals.get(b.mealKey) : undefined
      return tidy({
        id: b.source === 'work' ? undefined : (b.mealKey ?? b.id),
        time: b.allDay ? 'all day' : `${hhmm(b.start)}-${hhmm(endOf(b))}`,
        title: b.title,
        type: b.source === 'work' ? 'work' : b.batchId ? 'batch cook' : m ? SLOT_LABEL[m.slot].toLowerCase() : b.kind === 'event' ? 'appointment' : b.kind,
        timing: b.source === 'work' ? undefined : b.loose ? 'the app picked this time, it can move' : b.kind === 'task' && !b.auto && !b.done ? 'set time' : undefined,
        part: b.loose ? b.part : undefined,
        done: b.done,
        started: b.actualStart != null && !b.done,
        fromGoogle: b.source === 'google',
        important: b.important,
        okAtWork: b.okAtWork,
        prepMin: b.prepMin,
        note: m?.note,
        swapped: m?.source === 'swap',
      })
    }),
    ...(day.overflow.length ? { doesNotFit: day.overflow.map((o) => ({ id: o.id, title: o.title, minutes: o.durationMin })) } : {}),
    ...(day.date >= isoDateOf(now) ? { load: load(day, data.settings, now) } : {}),
  }
}

export function viewDays(p: Planner, data: DayData, dates: string[]) {
  return buildDays(dates, data, p.now).map((d) => viewDay(d, data, p.now))
}

/** Everything about a stretch of days, and what is waiting for a place in it. */
export async function planView(p: Planner, dates: string[], fetchFn: FetchFn) {
  const { data, calendar } = await dayData(p, dates, fetchFn)
  const today = isoDateOf(p.now)
  const left = unfinished(data, p.now)
  const mondays = [...new Set([today, ...dates].map(weekStart))].filter((m) => m >= weekStart(today)).sort()
  const inbox = (await p.all('inbox')).filter((i) => i.status === 'open')
  const task = (t: DayData['tasks'][number]) => tidy({ id: t.id, title: t.title, minutes: taskMinutes(t, data.history), important: t.important })
  return {
    now: `${today} ${hhmm(p.now)} (${dayOfWeek(today)})`,
    days: viewDays(p, data, dates),
    someTimeThatWeek: mondays.map((m) => ({ weekOf: m, items: weekTray(data.tasks, m, today).map(task) })).filter((w) => w.items.length > 0),
    stillOpenFromEarlierDays: [...left.tasks.map((t) => ({ ...task(t), wasFor: t.date })), ...left.blocks.map((b) => ({ id: b.id, title: b.title, minutes: b.durationMin, wasFor: isoDateOf(b.start) }))],
    inbox: inbox.slice(0, 40).map((i) => tidy({ id: i.id, text: i.text, putOff: i.later })),
    googleCalendar: calendar,
  }
}
