import { describe, expect, it } from 'vitest'
import { MINUTE, atTime, endOf, overlaps } from './blocks'
import { partOf, schedule, weekStart, type Unplaced } from './schedule'
import type { TimeBlock } from './types'

const D = '2026-12-26'
const at = (t: string) => atTime(D, t)
const early = at('05:00')
const item = (id: string, over: Partial<Unplaced> = {}): Unplaced => ({ id, title: id, kind: 'task', durationMin: 30, source: 'local', order: 1, ...over })
const fixed = (id: string, t: string, min: number, over: Partial<TimeBlock> = {}): TimeBlock => ({ id, title: id, kind: 'event', start: at(t), durationMin: min, source: 'local', ...over })
const times = (r: { placed: TimeBlock[] }) => Object.fromEntries(r.placed.map((b) => [b.id, new Date(b.start).toTimeString().slice(0, 5)]))
const run = (items: Unplaced[], blocks: TimeBlock[] = [], now = early, bufferMin = 10) => schedule({ date: D, now, fixed: blocks, items, bufferMin })

describe('giving loose tasks a time', () => {
  it('puts each at the start of its part of the day', () => {
    expect(times(run([item('a', { part: 'night' }), item('b', { part: 'morning' }), item('c', { part: 'evening' }), item('d', { part: 'afternoon' })]))).toEqual({ b: '07:00', d: '12:00', c: '17:00', a: '21:00' })
  })
  it('leaves breathing room, and goes in line order', () => {
    expect(times(run([item('b', { part: 'morning', order: 2 }), item('a', { part: 'morning', order: 1 })]))).toEqual({ a: '07:00', b: '07:40' })
  })
  it('goes around fixed things, which never move', () => {
    const r = run([item('a', { part: 'afternoon', durationMin: 60 })], [fixed('dentist', '12:30', 60)])
    expect(times(r)).toEqual({ a: '13:40' })
  })
  it('keeps out of work unless it may be done there', () => {
    const work = fixed('work', '09:00', 480, { source: 'work' })
    expect(times(run([item('a', { part: 'afternoon' }), item('b', { part: 'afternoon', okAtWork: true })], [work]))).toEqual({ b: '12:00', a: '17:00' })
    expect(run([item('a', { part: 'afternoon' })], [work]).placed[0].spilled).toBe(true)
  })
  it('slides what is not started in quarter hours, and holds still in between', () => {
    const a = item('a', { part: 'morning' })
    expect(times(run([a], [], at('08:01')))).toEqual({ a: '08:00' })
    expect(times(run([a], [], at('08:14')))).toEqual({ a: '08:00' })
    expect(times(run([a], [], at('08:16')))).toEqual({ a: '08:15' })
    expect(times(run([a], [], at('15:00')))).toEqual({ a: '15:00' })
  })
  it('waits for what you are in the middle of, even when it runs over', () => {
    const busy = fixed('x', '08:00', 30, { kind: 'task', actualStart: at('08:00') })
    expect(times(run([item('a', { part: 'morning' })], [busy], at('08:10')))).toEqual({ a: '08:40' })
    expect(times(run([item('a', { part: 'morning' })], [busy], at('09:00')))).toEqual({ a: '09:10' })
  })
  it('moves up when something finishes early, after a short break', () => {
    const done = fixed('x', '08:00', 120, { kind: 'task', done: true, actualStart: at('08:00'), actualEnd: at('08:20') })
    expect(times(run([item('a', { part: 'morning' })], [done], at('08:21')))).toEqual({ a: '08:30' })
  })
  it('never brings an evening task forward, and says when the day is full', () => {
    const r = run([item('a', { part: 'evening' }), item('b', { part: 'night', durationMin: 300 })], [fixed('party', '17:00', 340)])
    expect(r.placed).toEqual([])
    expect(r.overflow.map((o) => o.id).sort()).toEqual(['a', 'b'])
  })
  it('gives tasks with no part whatever is left, after the ones with a part', () => {
    expect(times(run([item('any', { order: 0 }), item('m', { part: 'morning', order: 5 })]))).toEqual({ m: '07:00', any: '07:40' })
  })
  it('never overlaps anything on a busy day, and does not depend on the order it is given', () => {
    const parts = ['morning', 'afternoon', 'evening', 'night', undefined] as const
    const items = Array.from({ length: 14 }, (_, i) => item(`t${i}`, { part: parts[i % 5], durationMin: 15 + (i % 4) * 20, order: i }))
    const blocks = [fixed('e1', '10:15', 50), fixed('e2', '13:05', 35), fixed('e3', '18:40', 75)]
    const r = run(items, blocks)
    const all = [...r.placed, ...blocks]
    for (const a of all) for (const b of all) if (a !== b) expect(overlaps(a, b), `${a.id} ${b.id}`).toBe(false)
    for (const p of r.placed) expect(endOf(p)).toBeLessThanOrEqual(at('23:00'))
    expect(run([...items].reverse(), blocks)).toEqual(r)
    expect(r.placed.every((p) => p.start % (5 * MINUTE) === 0)).toBe(true)
  })
})

it('knows parts of the day and weeks that start on Monday', () => {
  expect([at('05:00'), at('11:59'), at('12:00'), at('20:00'), at('23:30')].map((t) => partOf(t))).toEqual(['morning', 'morning', 'afternoon', 'evening', 'night'])
  expect(weekStart('2026-12-26')).toBe('2026-12-21')
  expect(weekStart('2026-12-27')).toBe('2026-12-21')
  expect(weekStart('2026-12-28')).toBe('2026-12-28')
})
