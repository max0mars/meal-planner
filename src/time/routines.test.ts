import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db'
import { atTime } from './blocks'
import { isDueOn, materialiseRoutines, routineBlockId, routinesDueOn, skipRoutineToday } from './routines'
import type { Routine } from './types'

const routine = (over: Partial<Routine> = {}): Routine => ({ id: 'r1', title: 'Medication', durationMin: 5, kind: 'routine', anchor: '2026-01-01', active: true, time: '08:00', ...over })

beforeEach(async () => {
  await db.routines.clear()
  await db.blocks.clear()
})

describe('which routines are due', () => {
  it('on chosen weekdays', () => {
    const mwf = routine({ days: [1, 3, 5] })
    expect(isDueOn(mwf, '2026-12-21')).toBe(true) // Monday
    expect(isDueOn(mwf, '2026-12-22')).toBe(false) // Tuesday
    expect(isDueOn(mwf, '2026-12-27')).toBe(false) // Sunday
  })

  it('every day when no days or interval are given', () => {
    expect(isDueOn(routine(), '2026-12-26')).toBe(true)
    expect(isDueOn(routine({ days: [] }), '2026-12-27')).toBe(true)
  })

  it('every N days, counted from the anchor', () => {
    const r = routine({ everyNDays: 3, anchor: '2026-12-01' })
    expect([1, 2, 3, 4, 5, 6, 7].map((d) => isDueOn(r, `2026-12-0${d}`))).toEqual([true, false, false, true, false, false, true])
    expect(isDueOn(r, '2026-11-28')).toBe(false) // before it began
  })

  it('stays right across the clocks changing, because it counts dates and not hours', () => {
    const weekly = routine({ everyNDays: 7, anchor: '2026-03-01' })
    expect(['2026-03-08', '2026-03-15', '2026-03-22', '2026-03-29'].every((d) => isDueOn(weekly, d))).toBe(true) // clocks change on the 8th (US) and the 29th (Europe)
    expect(['2026-03-09', '2026-03-30'].some((d) => isDueOn(weekly, d))).toBe(false)
    expect(isDueOn(routine({ days: [0] }), '2026-10-25')).toBe(true) // a Sunday when European clocks go back
  })

  it('never when it is turned off', () => {
    expect(isDueOn(routine({ active: false }), '2026-12-21')).toBe(false)
  })

  it('lists due routines with a set time first, in time order', () => {
    const list = routinesDueOn('2026-12-21', [routine({ id: 'c', title: 'C', time: undefined }), routine({ id: 'b', title: 'B', time: '20:00' }), routine({ id: 'a', title: 'A', time: '08:00' }), routine({ id: 'x', days: [2] })])
    expect(list.map((r) => r.id)).toEqual(['a', 'b', 'c'])
  })
})

describe('making the day’s blocks', () => {
  it('makes one block per due routine with a set time, at that time', async () => {
    await db.routines.bulkAdd([routine(), routine({ id: 'r2', title: 'Water plants', time: '18:30', days: [1] }), routine({ id: 'r3', title: 'No time', time: undefined }), routine({ id: 'r4', title: 'Tuesdays', days: [2] })])
    expect(await materialiseRoutines('2026-12-21')).toBe(2)
    const blocks = await db.blocks.toArray()
    expect(blocks.map((b) => b.title).sort()).toEqual(['Medication', 'Water plants'])
    expect(blocks.find((b) => b.title === 'Medication')).toMatchObject({ id: routineBlockId('r1', '2026-12-21'), kind: 'routine', start: atTime('2026-12-21', '08:00'), durationMin: 5, routineId: 'r1', source: 'local' })
  })

  it('makes each exactly once, however many times it runs, and at once if run together', async () => {
    await db.routines.add(routine())
    await Promise.all([materialiseRoutines('2026-12-21'), materialiseRoutines('2026-12-21'), materialiseRoutines('2026-12-21')])
    expect(await materialiseRoutines('2026-12-21')).toBe(0)
    expect(await db.blocks.count()).toBe(1)
  })

  it('makes a block for each day it is run for, one per day across the clocks changing', async () => {
    await db.routines.add(routine())
    for (const d of ['2026-03-07', '2026-03-08', '2026-03-09']) await materialiseRoutines(d)
    const blocks = (await db.blocks.toArray()).sort((a, b) => a.start - b.start)
    expect(blocks.map((b) => new Date(b.start).getHours())).toEqual([8, 8, 8]) // 08:00 local every day
  })

  it('does not bring back a block you skipped', async () => {
    await db.routines.add(routine())
    await materialiseRoutines('2026-12-21')
    await db.blocks.update(routineBlockId('r1', '2026-12-21'), { skipped: true })
    await materialiseRoutines('2026-12-21')
    expect((await db.blocks.toArray()).filter((b) => !b.skipped)).toHaveLength(0)
    expect(await db.blocks.count()).toBe(1)
  })
})

describe('skipping a routine today', () => {
  it('skips that day only, and the schedule is untouched', async () => {
    const r = routine({ days: [1] })
    await db.routines.add(r)
    await materialiseRoutines('2026-12-21')
    const edit = await skipRoutineToday(r, '2026-12-21')
    expect((await db.blocks.get(routineBlockId('r1', '2026-12-21')))!.skipped).toBe(true)
    expect(await db.routines.get('r1')).toMatchObject({ days: [1], active: true })
    expect(isDueOn((await db.routines.get('r1'))!, '2026-12-28')).toBe(true) // next Monday is as before
    await materialiseRoutines('2026-12-28')
    expect((await db.blocks.get(routineBlockId('r1', '2026-12-28')))!.skipped).toBeFalsy()
    await edit.undo()
    expect((await db.blocks.get(routineBlockId('r1', '2026-12-21')))!.skipped).toBeFalsy()
  })

  it('can skip a routine with no block yet', async () => {
    const r = routine()
    await db.routines.add(r)
    const edit = await skipRoutineToday(r, '2026-12-21')
    expect(await materialiseRoutines('2026-12-21')).toBe(0) // the skipped one is not made again
    await edit.undo()
    expect(await db.blocks.count()).toBe(0)
  })
})
