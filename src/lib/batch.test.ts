import { describe, expect, it } from 'vitest'
import type { Batch } from '../types'
import { activeBatch, batchSessions, isWaiting, nextRemix, portionsToCook, remixPlan, splitLabel, splitPortions } from './batch'

const TODAY = '2026-12-20'

describe('how much to cook', () => {
  it('covers the days at your portions a day, less what you already have, and never under two', () => {
    expect(portionsToCook(3, 2, 0)).toBe(6)
    expect(portionsToCook(3, 2, 2)).toBe(4)
    expect(portionsToCook(2, 2, 10)).toBe(2)
    expect(portionsToCook(4, 1, 0)).toBe(4)
  })
})

describe('fridge and freezer', () => {
  it('keeps what you will eat while it keeps, and freezes the rest', () => {
    const split = splitPortions(8, { keepsDays: 3, freezes: true }, 2)
    expect(split).toEqual({ fridge: 6, freezer: 2, tooMany: 0 })
    expect(splitLabel(8, split)).toBe('Makes 8 portions: 2 go in the freezer')
  })

  it('counts portions you already have as eaten first', () => {
    expect(splitPortions(6, { keepsDays: 4, freezes: true }, 2, 4)).toEqual({ fridge: 4, freezer: 2, tooMany: 0 })
  })

  it('says when there is more than you will eat in time and it does not freeze', () => {
    const split = splitPortions(10, { keepsDays: 3, freezes: false }, 2)
    expect(split).toEqual({ fridge: 10, freezer: 0, tooMany: 4 })
    expect(splitLabel(10, split)).toMatch(/more than you will eat before it goes off/)
  })

  it('all in the fridge when it fits', () => {
    expect(splitLabel(6, splitPortions(6, { keepsDays: 4, freezes: true }, 2))).toBe('Makes 6 portions')
  })
})

describe('remix plan', () => {
  const remixes = [
    { id: '11', title: 'Chili mac', estMinutes: 12 },
    { id: '12', title: 'Chili nachos', estMinutes: 10 },
    { id: '13', title: 'Chili potato', estMinutes: 12 },
  ]

  it('fills the days after the first with remixes, quickest first, taking turns', () => {
    expect(remixPlan(remixes, 3)).toEqual(['12', '11'])
    expect(remixPlan(remixes, 5)).toEqual(['12', '11', '13', '12'])
    expect(remixPlan(remixes, 1)).toEqual([])
    expect(remixPlan([], 4)).toEqual([])
  })

  it('swaps a day to the next remix with a tap', () => {
    expect(nextRemix(['12', '11', '13'], '11')).toBe('13')
    expect(nextRemix(['12', '11', '13'], '13')).toBe('12')
  })
})

describe('batch as shopping', () => {
  it('cooks the base on its day and needs each remix the days after', () => {
    const sessions = batchSessions({ recipeId: '1', portions: 6, plannedFor: '2026-12-22', remixPlan: ['11', '12'] }, TODAY)
    expect(sessions.map((s) => [s.recipeId, s.cookOn, s.servings])).toEqual([
      ['1', '2026-12-22', 6],
      ['11', '2026-12-23', 1],
      ['12', '2026-12-24', 1],
    ])
  })

  it('"whenever", or a day gone by, counts as today', () => {
    expect(batchSessions({ recipeId: '1', portions: 4, remixPlan: [] }, TODAY)[0].cookOn).toBe(TODAY)
    expect(batchSessions({ recipeId: '1', portions: 4, plannedFor: '2026-12-01', remixPlan: [] }, TODAY)[0].cookOn).toBe(TODAY)
  })
})

describe('which batch', () => {
  const b = (over: Partial<Batch>): Batch => ({ id: 'b', recipeId: '1', portions: 6, coastDays: 3, status: 'planned', remixPlan: [], createdOn: TODAY, ...over })

  it('is the planned one with the soonest day, with "whenever" last', () => {
    expect(activeBatch([b({ id: '1' }), b({ id: '2', plannedFor: '2026-12-25' }), b({ id: '3', status: 'cooked', plannedFor: '2026-12-21' })])?.id).toBe('2')
    expect(activeBatch([b({ id: '1', status: 'dropped' })])).toBeUndefined()
  })

  it('is waiting once its day has gone by, but "whenever" never is', () => {
    expect(isWaiting(b({ plannedFor: '2026-12-19' }), TODAY)).toBe(true)
    expect(isWaiting(b({ plannedFor: TODAY }), TODAY)).toBe(false)
    expect(isWaiting(b({}), TODAY)).toBe(false)
    expect(isWaiting(b({ plannedFor: '2026-12-19', status: 'cooked' }), TODAY)).toBe(false)
  })
})
