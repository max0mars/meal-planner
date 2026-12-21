import { describe, expect, it } from 'vitest'
import { allAlerts, dueAlerts, GRACE_MS, inQuietHours } from './alerts'
import { atTime, MINUTE } from './blocks'
import type { TimeBlock } from './types'

const day = '2026-12-21'
const at = (t: string) => atTime(day, t)
const block = (over: Partial<TimeBlock> = {}): TimeBlock => ({ id: 'b', title: 'Dentist', kind: 'event', start: at('15:00'), durationMin: 60, source: 'local', ...over })
const S = { leadMin: [10, 2], sound: true }

describe('warnings', () => {
  it('warns before it starts and before it ends, at each lead time', () => {
    const a = allAlerts([block()], S)
    expect(a.map((x) => [x.id, x.at])).toEqual([
      ['b:start:10', at('14:50')],
      ['b:start:2', at('14:58')],
      ['b:end:10', at('15:50')],
      ['b:end:2', at('15:58')],
    ])
    expect(a[0].text).toBe('Dentist starts in 10 min')
    expect(a[2].text).toBe('10 min left of Dentist')
  })

  it('is due once its time comes and stays due only for the grace period', () => {
    const b = [block()]
    expect(dueAlerts(b, at('14:49'), S)).toEqual([])
    expect(dueAlerts(b, at('14:50'), S).map((x) => x.id)).toEqual(['b:start:10'])
    expect(dueAlerts(b, at('14:50') + GRACE_MS, S)).toEqual([]) // too late to be useful
  })

  it('warns earlier by the time you need to get ready, and says so', () => {
    const [first] = allAlerts([block({ prepMin: 20 })], { leadMin: [10], sound: false }, '24h')
    expect(first.at).toBe(at('14:30'))
    expect(first.text).toBe('Dentist at 15:00: time to get ready')
  })

  it('skips blocks that are done, skipped, all-day or free, and ends longer than the block', () => {
    const none = [block({ done: true }), block({ id: 'c', skipped: true }), block({ id: 'd', allDay: true }), block({ id: 'e', kind: 'free' })]
    expect(allAlerts(none, S)).toEqual([])
    expect(allAlerts([block({ durationMin: 5 })], S).map((x) => x.id)).toEqual(['b:start:10', 'b:start:2', 'b:end:2'])
  })

  it('no lead times means no warnings', () => expect(allAlerts([block()], { leadMin: [], sound: true })).toEqual([]))
})

describe('quiet hours', () => {
  it('holds back warnings in the range, including one that crosses midnight', () => {
    expect(inQuietHours(at('23:30'), '22:00', '07:00')).toBe(true)
    expect(inQuietHours(at('06:59'), '22:00', '07:00')).toBe(true)
    expect(inQuietHours(at('07:00'), '22:00', '07:00')).toBe(false)
    expect(inQuietHours(at('12:00'), '13:00', '14:00')).toBe(false)
    expect(inQuietHours(at('12:00'), undefined, undefined)).toBe(false)
    expect(dueAlerts([block({ start: at('08:00') })], at('07:50'), { ...S, quietFrom: '07:30', quietTo: '08:30' })).toEqual([])
  })
})
void MINUTE
