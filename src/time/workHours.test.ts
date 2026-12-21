import { describe, expect, it } from 'vitest'
import { atTime } from './blocks'
import { DEFAULT_WORK_HOURS, isWorkTime, outsideWork, resolveWorkHours, workWindow } from './workHours'

// 2026-12-21 is a Monday, 2026-12-26 a Saturday
describe('work hours', () => {
  it('default to 09:00 to 17:00 on weekdays', () => {
    expect(isWorkTime(atTime('2026-12-21', '09:00'))).toBe(true)
    expect(isWorkTime(atTime('2026-12-21', '16:59'))).toBe(true)
    expect(isWorkTime(atTime('2026-12-21', '17:00'))).toBe(false)
    expect(isWorkTime(atTime('2026-12-21', '08:59'))).toBe(false)
    expect(isWorkTime(atTime('2026-12-26', '12:00'))).toBe(false)
  })

  it('use your own days, hours and where you work', () => {
    const mine = { 6: { start: '10:00', end: '14:00', location: 'office' as const } }
    expect(workWindow('2026-12-26', mine)).toMatchObject({ start: atTime('2026-12-26', '10:00'), end: atTime('2026-12-26', '14:00'), location: 'office' })
    expect(workWindow('2026-12-21', mine)).toBeNull()
    expect(resolveWorkHours(mine)).toBe(mine)
    expect(resolveWorkHours(undefined)).toBe(DEFAULT_WORK_HOURS)
  })

  it('treats an end before the start as no work, not a negative window', () => {
    expect(workWindow('2026-12-21', { 1: { start: '17:00', end: '09:00' } })).toBeNull()
  })

  it('lists the free time around work', () => {
    const free = outsideWork('2026-12-21')
    expect(free).toEqual([
      { start: atTime('2026-12-21', '00:00'), end: atTime('2026-12-21', '09:00') },
      { start: atTime('2026-12-21', '17:00'), end: atTime('2026-12-22', '00:00') },
    ])
    expect(outsideWork('2026-12-26')).toHaveLength(1)
  })
})
