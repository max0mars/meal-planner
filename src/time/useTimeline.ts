import { useEffect, useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db, withDefaults } from '../db'
import { todayIso } from '../lib/pantry'
import { blocksOnDay, currentBlock, dayBounds, nextBlock, sortBlocks } from './blocks'
import { useCalendar } from './calendarStore'
import { mergeCalendar } from './googleCalendar'
import { mealBlocksOn } from './mealBlocks'
import type { TimeBlock } from './types'

export interface Timeline {
  /** Everything on the day, earliest first: your blocks and the derived meals. */
  blocks: TimeBlock[]
  current?: TimeBlock
  next?: TimeBlock
  /** The moment this was worked out for. It moves on every minute. */
  now: number
  /** The calendar could not be reached, so its events may be out of date. */
  stale: boolean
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

/** The day's blocks, with what is happening now and what is next. Null until loaded. */
export function useTimeline(isoDate: string = todayIso()): Timeline | null {
  const tick = useNow()
  const calendar = useCalendar()
  const data = useLiveQuery(async () => {
    const { start, end } = dayBounds(isoDate)
    const [stored, logs, batches, recipes, settings] = await Promise.all([
      // a block can begin the day before and run into this one, so look back a day
      db.blocks.where('start').between(start - 86_400_000, end, true, false).toArray(),
      db.mealLogs.where('date').between(isoDate, isoDate + '\uffff').toArray(),
      db.batches.where('status').equals('planned').toArray(),
      db.recipes.toArray(),
      db.settings.get('settings'),
    ])
    return { stored, logs, batches, recipes, settings, loadedAt: Date.now() }
  }, [isoDate])

  return useMemo(() => {
    if (!data) return null
    // a block you add this second starts now: never read the time as older than the data it came with
    const now = Math.max(tick, data.loadedAt)
    const recipes = new Map(data.recipes.map((r) => [r.id, r]))
    const meals = mealBlocksOn(isoDate, { logs: data.logs, batches: data.batches, recipes, mealTimes: withDefaults(data.settings).mealTimes })
    const blocks = sortBlocks([...mergeCalendar(blocksOnDay(data.stored, isoDate), blocksOnDay(calendar.blocks, isoDate)), ...meals])
    const current = currentBlock(blocks, now)
    return { blocks, current, next: nextBlock(blocks, now, current), now, stale: calendar.stale }
  }, [data, isoDate, tick, calendar])
}
