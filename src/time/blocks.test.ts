import { describe, expect, it } from 'vitest'
import { atTime, blocksOnDay, currentBlock, dayBounds, endOf, isoDateOf, nextBlock, overlaps, remainingMs, sortBlocks } from './blocks'
import type { TimeBlock } from './types'

const D = '2026-12-21'
const at = (hhmm: string, date = D) => atTime(date, hhmm)
let n = 0
const block = (hhmm: string, durationMin: number, over: Partial<TimeBlock> = {}): TimeBlock => ({
  id: `b${n++}`, title: 'x', kind: 'task', start: at(hhmm), durationMin, source: 'local', ...over,
})

describe('current and next', () => {
  it('finds the block you are in, and the next one', () => {
    const a = block('09:00', 60)
    const b = block('10:30', 30)
    expect(currentBlock([b, a], at('09:30'))).toBe(a)
    expect(nextBlock([b, a], at('09:30'), a)).toBe(b)
  })

  it('has no current block in a gap, and the next is the one after', () => {
    const a = block('09:00', 30)
    const b = block('11:00', 30)
    expect(currentBlock([a, b], at('10:00'))).toBeUndefined()
    expect(nextBlock([a, b], at('10:00'))).toBe(b)
  })

  it('back to back: at the shared moment the second has started and the first is over', () => {
    const a = block('09:00', 30)
    const b = block('09:30', 30)
    expect(currentBlock([a, b], at('09:30'))).toBe(b)
    expect(currentBlock([a, b], at('09:29'))).toBe(a)
    expect(overlaps(a, b)).toBe(false)
  })

  it('overlapping blocks: the one that began last is current, and the other is not "next"', () => {
    const long = block('09:00', 120)
    const inner = block('09:30', 30)
    expect(overlaps(long, inner)).toBe(true)
    expect(currentBlock([long, inner], at('09:45'))).toBe(inner)
    expect(nextBlock([long, inner], at('09:45'), inner)).toBeUndefined()
  })

  it('ignores done, skipped and free blocks', () => {
    const done = block('09:00', 60, { done: true })
    const skipped = block('09:00', 60, { skipped: true })
    const free = block('09:00', 60, { kind: 'free' })
    expect(currentBlock([done, skipped, free], at('09:30'))).toBeUndefined()
    expect(nextBlock([block('08:00', 60, { done: true }), free], at('07:00'))).toBeUndefined()
  })

  it('keeps a block you started that has run over, until you finish it', () => {
    const started = block('09:00', 30, { actualStart: at('09:02') })
    const notStarted = block('09:00', 30)
    expect(currentBlock([started], at('09:50'))).toBe(started)
    expect(currentBlock([notStarted], at('09:50'))).toBeUndefined()
  })

  it('a day with no blocks has neither', () => {
    expect(currentBlock([], at('12:00'))).toBeUndefined()
    expect(nextBlock([], at('12:00'))).toBeUndefined()
  })
})

describe('time left', () => {
  it('counts down to the end and goes negative once over', () => {
    const a = block('09:00', 30)
    expect(remainingMs(a, at('09:10'))).toBe(20 * 60_000)
    expect(remainingMs(a, at('09:40'))).toBe(-10 * 60_000)
    expect(endOf(a)).toBe(at('09:30'))
  })
})

describe('days and midnight', () => {
  it('a block that crosses midnight is on both days', () => {
    const late = block('23:30', 90)
    expect(blocksOnDay([late], D)).toEqual([late])
    expect(blocksOnDay([late], '2026-12-22')).toEqual([late])
    expect(blocksOnDay([late], '2026-12-23')).toEqual([])
  })

  it('a block ending exactly at midnight is not on the next day', () => {
    const b = block('23:00', 60)
    expect(blocksOnDay([b], '2026-12-22')).toEqual([])
  })

  it('measures a day across the clocks changing (a 23 hour day)', () => {
    // 2026-03-29 is the clocks-forward day in the UK and most of Europe; elsewhere it is an ordinary 24 hours
    const { start, end } = dayBounds('2026-03-29')
    const hours = (end - start) / 3_600_000
    expect([23, 24]).toContain(hours)
    expect(isoDateOf(start)).toBe('2026-03-29')
    expect(isoDateOf(end - 1)).toBe('2026-03-29')
  })

  it('sorts by start, then by shorter first, then by id', () => {
    const x = block('10:00', 60, { id: 'b' })
    const y = block('10:00', 30, { id: 'c' })
    const z = block('09:00', 30, { id: 'a' })
    expect(sortBlocks([x, y, z]).map((b) => b.id)).toEqual(['a', 'c', 'b'])
  })
})
