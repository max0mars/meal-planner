import { describe, expect, it } from 'vitest'
import { isDueOn, routinesDueOn } from './routines'
import type { Routine } from './types'

const routine = (over: Partial<Routine> = {}): Routine => ({ id: 'r1', title: 'Medication', durationMin: 5, kind: 'routine', anchor: '2026-01-01', active: true, time: '08:00', ...over })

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
