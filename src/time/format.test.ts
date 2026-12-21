import { describe, expect, it } from 'vitest'
import { atTime } from './blocks'
import { clockLabel, durationLabel, minutesLabel, startsInLabel } from './format'

const MIN = 60_000

describe('time labels', () => {
  it('says minutes left, rounding up', () => {
    expect(minutesLabel(12 * MIN)).toBe('12 min left')
    expect(minutesLabel(11.2 * MIN)).toBe('12 min left')
    expect(minutesLabel(1 * MIN)).toBe('1 min left')
    expect(minutesLabel(30_000)).toBe('Less than a minute left')
  })

  it('says hours and minutes once there are more than 59', () => {
    expect(minutesLabel(65 * MIN)).toBe('1 hr 5 min left')
    expect(durationLabel(120 * MIN)).toBe('2 hr')
  })

  it('is calm once a block has run over', () => {
    expect(minutesLabel(-5 * MIN)).toBe('Running over, 5 min')
    expect(minutesLabel(-30_000)).toBe('Running over, 1 min')
    expect(minutesLabel(-5 * MIN)).not.toMatch(/overdue|late|behind/i)
  })

  it('says when something starts', () => {
    expect(startsInLabel(20 * MIN)).toBe('starts in 20 min')
    expect(startsInLabel(90 * MIN)).toBe('starts in 1 hr 30 min')
    expect(startsInLabel(20_000)).toBe('starting now')
    expect(startsInLabel(-5 * MIN)).toBe('starting now')
  })

  it('shows the clock the way the setting asks', () => {
    expect(clockLabel(atTime('2026-12-21', '18:30'), '12h')).toBe('6:30 PM')
    expect(clockLabel(atTime('2026-12-21', '18:30'), '24h')).toBe('18:30')
    expect(clockLabel(atTime('2026-12-21', '00:05'), '12h')).toBe('12:05 AM')
    expect(clockLabel(atTime('2026-12-21', '12:00'), '12h')).toBe('12:00 PM')
    expect(clockLabel(atTime('2026-12-21', '07:05'), '24h')).toBe('07:05')
  })
})
