import { describe, expect, it } from 'vitest'
import { atTime } from './blocks'
import { ceilToStep, freeGaps, placeBlocks, planWindows } from './planDay'
import type { Flexible } from './planDay'

const D = '2026-12-26' // a Saturday: no work
const at = (hhmm: string, date = D) => atTime(date, hhmm)
const fixed = (hhmm: string, durationMin: number) => ({ start: at(hhmm), durationMin })
const task = (title: string, durationMin: number): Flexible => ({ title, durationMin, kind: 'task' })
const day = { start: at('09:00'), end: at('17:00') }
const times = (p: ReturnType<typeof placeBlocks>) => p.placed.map((x) => [x.title, new Date(x.start).toTimeString().slice(0, 5)])

describe('placing tasks in the gaps', () => {
  it('fills the day from the start, with a buffer between tasks', () => {
    const p = placeBlocks([], [task('A', 30), task('B', 30)], day, 10)
    expect(times(p)).toEqual([['A', '09:00'], ['B', '09:40']])
    expect(p.overflow).toEqual([])
  })

  it('goes around fixed blocks and leaves a buffer either side', () => {
    const p = placeBlocks([fixed('10:00', 60)], [task('A', 45), task('B', 45)], day, 10)
    // 09:00 to 09:50 is free before the meeting (10:00 minus the buffer): A fits, B does not fit there but fits after
    expect(times(p)).toEqual([['A', '09:00'], ['B', '11:10']])
  })

  it('puts a task in a later gap when it does not fit an earlier one', () => {
    const p = placeBlocks([fixed('09:30', 30)], [task('Long', 90), task('Short', 10)], day, 0)
    expect(times(p)).toEqual([['Short', '09:00'], ['Long', '10:00']])
  })

  it('returns what does not fit as overflow, in the order given', () => {
    const p = placeBlocks([], [task('A', 240), task('B', 240), task('C', 60), task('D', 15)], day, 0)
    expect(times(p)).toEqual([['A', '09:00'], ['B', '13:00']])
    expect(p.overflow.map((x) => x.title)).toEqual(['C', 'D'])
  })

  it('handles more tasks than time without throwing, and an empty day', () => {
    expect(placeBlocks([], Array.from({ length: 50 }, (_, i) => task(`T${i}`, 60)), day, 10).overflow.length).toBeGreaterThan(40)
    expect(placeBlocks([], [], day, 10)).toEqual({ placed: [], overflow: [] })
    expect(placeBlocks([], [task('A', 30)], [], 10).overflow).toHaveLength(1)
  })

  it('starts on a tidy five minutes', () => {
    const p = placeBlocks([], [task('A', 30)], { start: at('09:03'), end: at('12:00') }, 10)
    expect(times(p)).toEqual([['A', '09:05']])
    expect(ceilToStep(at('09:05'))).toBe(at('09:05'))
  })

  it('never moves a fixed block, even if tasks cannot fit around it', () => {
    const f = [fixed('09:00', 480)]
    const p = placeBlocks(f, [task('A', 30)], day, 10)
    expect(p.placed).toEqual([])
    expect(f).toEqual([fixed('09:00', 480)])
  })

  it('uses several windows (before and after work), earliest gap first', () => {
    const p = placeBlocks([], [task('A', 60), task('B', 60)], [{ start: at('07:00'), end: at('08:00') }, { start: at('18:00'), end: at('22:00') }], 10)
    expect(times(p)).toEqual([['A', '07:00'], ['B', '18:00']])
  })

  it('works across midnight: a fixed block that runs into the next day only takes the rest of this one', () => {
    const gaps = freeGaps([{ start: at('21:00'), durationMin: 240 }], [{ start: at('18:00'), end: at('22:00') }], 0)
    expect(gaps).toEqual([{ start: at('18:00'), end: at('21:00') }])
  })
})

describe('where a day can be planned', () => {
  it('is the waking day outside work', () => {
    // Monday 2026-12-21: work 09:00 to 17:00
    expect(planWindows('2026-12-21', { 1: { start: '09:00', end: '17:00' } })).toEqual([
      { start: atTime('2026-12-21', '07:00'), end: atTime('2026-12-21', '09:00') },
      { start: atTime('2026-12-21', '17:00'), end: atTime('2026-12-21', '22:00') },
    ])
    expect(planWindows(D, {})).toEqual([{ start: at('07:00'), end: at('22:00') }])
  })

  it('can use work hours too', () => {
    expect(planWindows('2026-12-21', { 1: { start: '09:00', end: '17:00' } }, { useWork: true })).toHaveLength(1)
  })

  it('starts from now when planning today', () => {
    expect(planWindows(D, {}, { from: at('13:02') })).toEqual([{ start: at('13:05'), end: at('22:00') }])
    expect(planWindows(D, {}, { from: at('23:00') })).toEqual([])
  })
})
