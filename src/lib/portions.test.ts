import { describe, expect, it } from 'vitest'
import type { Leftover } from '../types'
import { addDays } from './expiry'
import { FREEZER_DAYS, coverageLabel, daysCovered, eatFirst, freezeChanges, portionStatus, portionWhen, readyPortions, thawChanges } from './portions'

const TODAY = '2026-12-20'
const p = (over: Partial<Leftover>): Leftover => ({ id: 'l', recipeId: '1', servingsLeft: 2, cookedOn: TODAY, expiresOn: addDays(TODAY, 3), ...over })

describe('portion status', () => {
  it('says how urgent cooked food is, and frozen food is never urgent', () => {
    expect(portionStatus(p({ expiresOn: addDays(TODAY, -1) }), TODAY)).toBe('expired')
    expect(portionStatus(p({ expiresOn: TODAY }), TODAY)).toBe('last-day')
    expect(portionStatus(p({ expiresOn: addDays(TODAY, 1) }), TODAY)).toBe('soon')
    expect(portionStatus(p({ expiresOn: addDays(TODAY, 3) }), TODAY)).toBe('ok')
    expect(portionStatus(p({ expiresOn: addDays(TODAY, 30), location: 'freezer' }), TODAY)).toBe('frozen')
  })

  it('puts it in plain words', () => {
    expect(portionWhen(p({ expiresOn: TODAY }), TODAY)).toBe('Eat today')
    expect(portionWhen(p({ expiresOn: addDays(TODAY, 1) }), TODAY)).toBe('Eat by tomorrow')
    expect(portionWhen(p({ expiresOn: addDays(TODAY, 3) }), TODAY)).toBe('Good for 3 days')
    expect(portionWhen(p({ expiresOn: addDays(TODAY, -2) }), TODAY)).toBe('Past its date')
  })
})

describe('eat first', () => {
  it('orders fridge food by eat-by date, then the freezer, and skips empty entries', () => {
    const later = p({ id: '1', expiresOn: addDays(TODAY, 3) })
    const sooner = p({ id: '2', expiresOn: addDays(TODAY, 1) })
    const frozen = p({ id: '3', expiresOn: addDays(TODAY, 40), location: 'freezer' })
    const empty = p({ id: '4', servingsLeft: 0, expiresOn: TODAY })
    expect(eatFirst([frozen, later, empty, sooner]).map((x) => x.id)).toEqual(['2', '1', '3'])
  })
})

describe('days of food ready', () => {
  it('counts in-date and frozen portions against how many you eat a day, to the half day', () => {
    const portions = [p({ servingsLeft: 3 }), p({ servingsLeft: 2, location: 'freezer', expiresOn: addDays(TODAY, 50) }), p({ servingsLeft: 4, expiresOn: addDays(TODAY, -1) })]
    expect(readyPortions(portions, TODAY)).toBe(5)
    expect(daysCovered(portions, 2, TODAY)).toBe(2.5)
    expect(daysCovered([], 2, TODAY)).toBe(0)
  })

  it('reads naturally', () => {
    expect(coverageLabel(0)).toBe('No cooked food ready')
    expect(coverageLabel(0.5)).toBe('Half a day of food ready')
    expect(coverageLabel(1)).toBe('About 1 day of food ready')
    expect(coverageLabel(2.5)).toBe('About 2½ days of food ready')
    expect(coverageLabel(3)).toBe('About 3 days of food ready')
  })
})

describe('freezing and thawing', () => {
  it('freezes all of an entry in place, with a long eat-by date', () => {
    const { update, add } = freezeChanges(p({ id: '1', servingsLeft: 2 }), 2, TODAY)
    expect(update).toEqual({ location: 'freezer', expiresOn: addDays(TODAY, FREEZER_DAYS) })
    expect(add).toBeUndefined()
  })

  it('freezes some of an entry as a new one, leaving the rest in the fridge', () => {
    const { update, add } = freezeChanges(p({ id: '1', servingsLeft: 5, name: 'Chili' }), 2, TODAY)
    expect(update).toEqual({ servingsLeft: 3 })
    expect(add).toMatchObject({ servingsLeft: 2, location: 'freezer', name: 'Chili' })
    expect(add).not.toHaveProperty('id')
  })

  it('thawing gives it a couple of days in the fridge', () => {
    expect(thawChanges(TODAY)).toEqual({ location: 'fridge', expiresOn: addDays(TODAY, 2) })
  })
})
