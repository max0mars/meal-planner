import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, withDefaults } from '../db'
import { addDays } from '../lib/expiry'
import { todayIso } from '../lib/pantry'
import { dayBounds } from './blocks'
import { buildDays, type Day, type DayData } from './buildDay'
import { useCalendar } from './calendarStore'

export interface Timeline extends Day {
  /** The moment this was worked out for. It moves on every minute. */
  now: number
  /** The calendar could not be reached, so its events may be out of date. */
  stale: boolean
  data: DayData
}

/** The current time, refreshed at the start of every minute so countdowns stay right without a reload. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    const tick = () => {
      setNow(Date.now())
      timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50)
    }
    timer = setTimeout(tick, 60_000 - (Date.now() % 60_000) + 50)
    // a phone that slept, or a tab brought back, should show the right time at once
    const wake = () => document.visibilityState === 'visible' && setNow(Date.now())
    document.addEventListener('visibilitychange', wake)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', wake)
    }
  }, [])
  return now
}

/** Everything days are worked out from, live. Blocks and logs reach back far enough to catch what was left unfinished. */
export function useDayData(from: string, to: string): { data: DayData; loadedAt: number; stale: boolean } | null {
  const calendar = useCalendar()
  const live = useLiveQuery(async () => {
    const back = addDays(from, -21)
    const [blocks, tasks, routines, history, usual, plans, portions, batches, recipes, logs, settings] = await Promise.all([
      db.blocks.where('start').between(dayBounds(back).start, dayBounds(to).end, true, false).toArray(),
      db.tasks.toArray(),
      db.routines.toArray(),
      db.blocks.orderBy('start').reverse().limit(300).toArray(),
      db.usualMeals.toArray(),
      db.mealPlans.where('date').between(back, to, true, true).toArray(),
      db.leftovers.toArray(),
      db.batches.toArray(),
      db.recipes.toArray(),
      db.mealLogs.where('date').between(back, to, true, true).toArray(),
      db.settings.get('settings'),
    ])
    return { blocks, tasks, routines, history, usual, plans, portions, batches, recipes, logs, settings: withDefaults(settings), loadedAt: Date.now() }
  }, [from, to])
  return useMemo(() => {
    if (!live) return null
    const { loadedAt, ...rest } = live
    return { data: { ...rest, calendar: calendar.blocks }, loadedAt, stale: calendar.stale }
  }, [live, calendar])
}

/** Several days at once, for the week. Null until loaded. */
export function useDays(dates: string[]): { days: Day[]; data: DayData; now: number; stale: boolean } | null {
  const tick = useNow()
  const today = todayIso(new Date(tick))
  const key = dates.join()
  const list = useMemo(() => key.split(','), [key])
  const first = list[0] < today ? list[0] : today
  const got = useDayData(first, list[list.length - 1] > today ? list[list.length - 1] : today)
  return useMemo(() => {
    if (!got) return null
    // a block you add this second starts now: never read the time as older than the data it came with
    const now = Math.max(tick, got.loadedAt)
    return { days: buildDays(list, got.data, now), data: got.data, now, stale: got.stale }
  }, [got, tick, list])
}

/** One day, with what is happening now and what is next. Null until loaded. */
export function useTimeline(isoDate: string = todayIso()): Timeline | null {
  const got = useDays([isoDate])
  return useMemo(() => got && { ...got.days[0], now: got.now, stale: got.stale, data: got.data }, [got])
}
