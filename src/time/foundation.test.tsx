// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { db } from '../db'
import { exportBackup, parseBackup, restoreBackup } from '../lib/backup'
import { MealPlannerDB } from '../db'
import { todayIso } from '../lib/pantry'
import { atTime } from './blocks'
import { addBlock, completeBlock, deleteBlock, extendBlock, moveBlock, skipBlock } from './blockEdit'
import { mealBlocksOn } from './mealBlocks'
import { useTimeline } from './useTimeline'

const TODAY = '2026-12-21'
const at = (hhmm: string, date = TODAY) => atTime(date, hhmm)

beforeEach(async () => {
  await Promise.all([db.blocks.clear(), db.mealLogs.clear(), db.batches.clear(), db.recipes.clear()])
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('the blocks table', () => {
  it('stores a block with a string id and an updatedAt', async () => {
    const { id } = await addBlock({ title: 'Write report', start: at('10:00'), durationMin: 45 })
    expect(await db.blocks.get(id)).toMatchObject({ id, title: 'Write report', kind: 'task', source: 'local', durationMin: 45 })
    expect((await db.blocks.get(id))!.updatedAt).toBeGreaterThan(0)
  })

  it('moves, extends, finishes, skips and deletes, and each can be undone', async () => {
    const add = await addBlock({ title: 'Laundry', start: at('10:00'), durationMin: 30 })
    const { id } = add
    const before = (await db.blocks.get(id))!
    // an undo is a change like any other, so it is stamped as new: that is what lets sync carry it to other devices
    const same = { ...before, updatedAt: expect.any(Number) }

    const moved = (await moveBlock(id, at('11:00')))!
    expect((await db.blocks.get(id))!.start).toBe(at('11:00'))
    await moved.undo()
    expect(await db.blocks.get(id)).toEqual(same)

    const extended = (await extendBlock(id, 15))!
    expect((await db.blocks.get(id))!.durationMin).toBe(45)
    await extended.undo()
    expect((await db.blocks.get(id))!.durationMin).toBe(30)

    const done = (await completeBlock(id, at('10:40')))!
    expect(await db.blocks.get(id)).toMatchObject({ done: true, actualEnd: at('10:40') })
    await done.undo()
    expect((await db.blocks.get(id))!.done).toBeUndefined()

    const skipped = (await skipBlock(id))!
    expect((await db.blocks.get(id))!.skipped).toBe(true)
    await skipped.undo()

    const gone = (await deleteBlock(id))!
    expect(await db.blocks.get(id)).toBeUndefined()
    await gone.undo()
    expect(await db.blocks.get(id)).toEqual(same)

    await add.undo() // undoing the add removes it
    expect(await db.blocks.count()).toBe(0)
  })

  it('does nothing, without an error, for a block that is not there', async () => {
    expect(await moveBlock('nope', 1)).toBeUndefined()
    expect(await deleteBlock('nope')).toBeUndefined()
  })

  it('goes into a backup and comes back out', async () => {
    const { id } = await addBlock({ title: 'Call', start: at('15:00'), durationMin: 20, kind: 'event' })
    const backup = await exportBackup(db)
    expect(backup.tables.blocks).toHaveLength(1)
    const target = new MealPlannerDB('time-backup-target')
    await restoreBackup(parseBackup(JSON.stringify(backup)), target)
    expect(await target.blocks.get(id)).toEqual(await db.blocks.get(id))
  })

  it('a backup saved before blocks existed restores with none', async () => {
    const backup = JSON.parse(JSON.stringify(await exportBackup(db)))
    delete backup.tables.blocks
    const parsed = parseBackup(JSON.stringify(backup))
    expect(parsed.tables.blocks).toEqual([])
  })
})

describe('meals on the timeline', () => {
  const recipes = new Map([['r1', { title: 'Big-pot chili', estMinutes: 90 }]])

  it('come from what you logged and the batch cooks you planned, with nothing stored', () => {
    const blocks = mealBlocksOn(TODAY, {
      recipes,
      mealTimes: { breakfast: '08:00', lunch: '12:30', dinner: '18:30', snack: '15:30' },
      logs: [
        { id: 'l1', date: TODAY, at: new Date(at('12:40')).toISOString(), kind: 'plate', label: 'Cheese toastie', servingsEaten: 1, kcal: 400, protein: 15 },
        { id: 'l2', date: TODAY, kind: 'plate', label: 'No time recorded', servingsEaten: 1, kcal: 1, protein: 1 },
      ],
      batches: [
        { id: 'b1', recipeId: 'r1', portions: 6, coastDays: 3, status: 'planned', plannedFor: TODAY, remixPlan: [], createdOn: TODAY },
        { id: 'b2', recipeId: 'r1', portions: 6, coastDays: 3, status: 'planned', remixPlan: [], createdOn: TODAY }, // "whenever": not on a day
        { id: 'b3', recipeId: 'r1', portions: 6, coastDays: 3, status: 'cooked', plannedFor: TODAY, remixPlan: [], createdOn: TODAY },
      ],
    })
    expect(blocks.map((b) => [b.title, b.kind, b.source, b.done ?? false])).toEqual([
      ['Cheese toastie', 'meal', 'meal', true],
      ['Cook Big-pot chili', 'meal', 'meal', false],
    ])
    expect(blocks[1]).toMatchObject({ start: at('18:30'), durationMin: 90, href: '/cook' })
  })

  it('only shows the ones on that day', () => {
    const blocks = mealBlocksOn('2026-12-22', {
      recipes, logs: [{ id: 'l1', date: TODAY, at: new Date(at('12:40')).toISOString(), servingsEaten: 1, kcal: 1, protein: 1 }], batches: [],
    })
    expect(blocks).toEqual([])
  })
})

describe('useTimeline', () => {
  it('returns the day with the current and next blocks, merged with meals', async () => {
    const today = todayIso()
    const now = Date.now()
    await addBlock({ title: 'Now task', start: now - 5 * 60_000, durationMin: 30 })
    await addBlock({ title: 'Later task', start: now + 60 * 60_000, durationMin: 30 })
    await addBlock({ title: 'Tomorrow task', start: now + 30 * 3_600_000, durationMin: 30 })
    const { result } = renderHook(() => useTimeline(today))
    await waitFor(() => expect(result.current?.current?.title).toBe('Now task'))
    expect(result.current!.next?.title).toBe('Later task')
    expect(result.current!.blocks.map((b) => b.title)).not.toContain('Tomorrow task')
  })

  it('moves on by itself every minute, with no reload', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const start = new Date()
    start.setHours(10, 0, 20, 0)
    vi.setSystemTime(start)
    await db.blocks.add({ id: 'short', title: 'Short', kind: 'task', start: start.getTime() - 60_000, durationMin: 2, source: 'local' })
    const { result } = renderHook(() => useTimeline(todayIso(start)))
    await vi.waitFor(() => expect(result.current?.current?.id).toBe('short'))
    await act(async () => {
      vi.advanceTimersByTime(130_000)
    })
    await vi.waitFor(() => expect(result.current?.current).toBeUndefined())
    expect(result.current!.now).toBeGreaterThan(start.getTime() + 60_000)
  })

  it('has empty blocks on a day with nothing', async () => {
    const { result } = renderHook(() => useTimeline('2031-01-01'))
    await waitFor(() => expect(result.current).not.toBeNull())
    expect(result.current).toMatchObject({ blocks: [], current: undefined, next: undefined })
  })
})
