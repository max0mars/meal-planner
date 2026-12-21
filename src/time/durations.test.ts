import { describe, expect, it } from 'vitest'
import { actualMinutes, insights, median, suggestedDuration, transitionEstimate } from './durations'
import { MINUTE } from './blocks'
import type { TimeBlock } from './types'

const T0 = Date.parse('2026-12-01T09:00:00Z')
let n = 0
const done = (title: string, took: number, over: Partial<TimeBlock> = {}): TimeBlock => {
  const start = T0 + n++ * 3_600_000
  return { id: `b${n}`, title, kind: 'task', start, durationMin: 30, source: 'local', done: true, actualStart: start, actualEnd: start + took * MINUTE, ...over }
}

describe('real durations', () => {
  it('counts only finished blocks that recorded a start, and ignores skipped and implausible ones', () => {
    expect(actualMinutes(done('a', 25))).toBe(25)
    expect(actualMinutes(done('a', 25, { actualStart: undefined }))).toBeNull()
    expect(actualMinutes(done('a', 25, { done: false }))).toBeNull()
    expect(actualMinutes(done('a', 25, { skipped: true }))).toBeNull()
    expect(actualMinutes(done('a', 200))).toBeNull() // forgot to tap Done
  })

  it('needs three samples, then suggests the median to the nearest 5 minutes', () => {
    expect(suggestedDuration('Email', [done('Email', 20), done('email', 25)])).toBeNull()
    const three = [done('Email', 20), done('email ', 40), done('EMAIL', 44)]
    expect(suggestedDuration('Email', three)).toEqual({ minutes: 40, samples: 3 })
  })

  it('is not thrown by one outlier, and uses only the most recent ten', () => {
    const blocks = [done('x', 10), done('x', 10), done('x', 10), done('x', 85)]
    expect(suggestedDuration('x', blocks)!.minutes).toBe(10)
    const old = Array.from({ length: 10 }, () => done('y', 60))
    const recent = Array.from({ length: 10 }, () => done('y', 15))
    expect(suggestedDuration('y', [...old, ...recent])!.minutes).toBe(15)
  })

  it('groups a routine by its id even if renamed', () => {
    const r = [done('Pills', 5, { routineId: 'r1' }), done('Meds', 5, { routineId: 'r1' }), done('Pills morning', 10, { routineId: 'r1' })]
    expect(suggestedDuration('Pills', r, 'r1')!.samples).toBe(3)
  })

  it('median of an even count averages the middle two', () => expect(median([1, 2, 3, 10])).toBe(2.5))
})

describe('time between things', () => {
  const pair = (gapMin: number) => {
    const a = done('a', 20)
    return [a, done('b', 20, { actualStart: a.actualEnd! + gapMin * MINUTE, actualEnd: a.actualEnd! + (gapMin + 20) * MINUTE })]
  }
  it('keeps the default until there are enough gaps, then uses the usual one', () => {
    expect(transitionEstimate(pair(15), 10)).toBe(10)
    const many: TimeBlock[] = []
    let t = T0
    for (let i = 0; i < 8; i++) {
      many.push({ id: `t${i}`, title: `t${i}`, kind: 'task', start: t, durationMin: 20, source: 'local', done: true, actualStart: t, actualEnd: t + 20 * MINUTE })
      t += 35 * MINUTE // 15 min after each finish
    }
    expect(transitionEstimate(many, 10)).toBe(15)
  })
})

describe('insights', () => {
  it('lists what you planned beside what it usually takes', () => {
    const rows = insights([done('Email', 20), done('Email', 20), done('Email', 24), done('Walk', 40, { durationMin: 45 })])
    expect(rows[0]).toMatchObject({ title: 'Email', estimateMin: 30, usualMin: 20, samples: 3 })
    expect(rows[1]).toMatchObject({ title: 'Walk', samples: 1 })
  })
})
