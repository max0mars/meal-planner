import { describe, expect, it } from 'vitest'
import { withDefaults } from '../db'
import { DEFAULT_ALERTS, allAlerts, blockAlerts, dayAlerts, dueAlerts, idleSince, inQuietHours } from './alerts'
import { atTime } from './blocks'
import type { Day } from './buildDay'
import type { TimeBlock } from './types'

const D = '2026-12-26' // Saturday
const at = (t: string, d = D) => atTime(d, t)
const block = (over: Partial<TimeBlock> = {}): TimeBlock => ({ id: 'b', title: 'Dentist', kind: 'event', start: at('15:00'), durationMin: 60, source: 'local', ...over })
const day = (blocks: TimeBlock[], current?: TimeBlock, date = D): Day => ({ date, blocks, overflow: [], meals: [], current })
const settings = withDefaults({ id: 'settings' } as never)
const none = new Map<string, number>()
const due = (b: TimeBlock, t: string, acks = none) => dueAlerts(blockAlerts([b], DEFAULT_ALERTS), at(t), DEFAULT_ALERTS, acks)

describe('reminders for one thing', () => {
  it('an appointment is said at each lead time and when it begins, each until the next takes over', () => {
    expect(due(block(), '14:49')).toEqual([])
    expect(due(block(), '14:50').map((a) => [a.text, a.level])).toEqual([['Dentist starts in 10 min', 'full']])
    expect(due(block(), '14:57').map((a) => a.text)).toEqual(['Dentist starts in 10 min'])
    expect(due(block(), '14:58').map((a) => a.text)).toEqual(['Dentist starts in 2 min'])
    expect(due(block(), '15:05').map((a) => a.text)).toEqual(['Time for Dentist'])
  })
  it('a screen that was off says only what matters now, not everything it missed', () => {
    expect(due(block(), '15:10')).toHaveLength(1)
    expect(due(block(), '15:40')).toEqual([])
  })
  it('counts back from when you have to leave', () => {
    const work = block({ title: 'Work', source: 'work', start: at('09:00'), durationMin: 480, prepMin: 30 })
    expect(due(work, '08:20').map((a) => a.text)).toEqual(['Leave for work in 10 min'])
    expect(due(work, '08:30').map((a) => a.text)).toEqual(['Time to leave for work'])
    expect(due(work, '09:01')).toEqual([])
    expect(due(block({ prepMin: 20 }), '14:40').map((a) => a.text)).toEqual(['Time to get ready for Dentist, at 3:00 PM'])
  })
  it('a meal keeps asking for an hour and a half', () => {
    const lunch = block({ kind: 'meal', source: 'meal', title: 'Tacos', mealKey: `${D}:lunch`, durationMin: 20 })
    expect(due(lunch, '14:51')[0].text).toBe('Lunch in 10 min: Tacos')
    expect(due(lunch, '16:20')[0]).toMatchObject({ text: 'Time to eat. Lunch: Tacos', level: 'full' })
    expect(due(lunch, '16:31')).toEqual([])
  })
  it('a task gets one soft reminder when its turn comes, with the same id wherever its time moves to', () => {
    const task = block({ kind: 'task', loose: true, auto: true })
    expect(due(task, '14:55')).toEqual([])
    expect(due(task, '15:00')).toMatchObject([{ id: 'b:now', level: 'soft' }])
    expect(due({ ...task, start: at('15:15') }, '15:15')).toMatchObject([{ id: 'b:now' }])
    expect(due(task, '15:00', new Map([['b:now', 1]]))).toEqual([])
    expect(due({ ...task, important: true }, '15:00')[0].level).toBe('full')
  })
  it('tells you when time is running out on what you started', () => {
    const task = block({ kind: 'task', actualStart: at('15:00') })
    expect(due(task, '15:50')[0].text).toBe('10 min left of Dentist')
    expect(due(task, '16:00')[0].text).toBe('That is the time for Dentist')
  })
  it('says nothing for what is done, skipped, all day or free', () => {
    for (const over of [{ done: true }, { skipped: true }, { allDay: true }, { kind: 'free' as const }]) expect(blockAlerts([block(over)], DEFAULT_ALERTS)).toEqual([])
  })
  it('is silent in quiet hours, which may cross midnight, and puts important things first', () => {
    expect(due(block({ start: at('23:30') }), '23:30')).toEqual([])
    expect(inQuietHours(at('02:00'), '23:00', '07:00')).toBe(true)
    expect(inQuietHours(at('12:00'), '23:00', '07:00')).toBe(false)
    expect(inQuietHours(at('02:00'), '', '')).toBe(false)
    const both = blockAlerts([block({ id: 't', kind: 'task', loose: true }), block({ id: 'e' })], DEFAULT_ALERTS)
    expect(dueAlerts(both, at('15:00'), DEFAULT_ALERTS)[0].blockId).toBe('e')
  })
})

describe('losing track of time', () => {
  it('asks once nothing has been started for a while, and an answer starts the wait again', () => {
    const task = block({ kind: 'task', done: true, actualStart: at('09:00'), actualEnd: at('10:00'), start: at('09:00') })
    expect(idleSince(day([task]), settings, none, at('10:30'))).toBe(at('10:00'))
    const idle = (t: string, acks = none) => dueAlerts(dayAlerts(day([task]), settings, acks, at(t)), at(t), DEFAULT_ALERTS, acks).filter((a) => a.kind === 'idle')
    expect(idle('10:44')).toEqual([])
    expect(idle('10:45')).toHaveLength(1)
    const acks = new Map([[`idle:${at('10:00')}`, at('10:46')]])
    expect(idle('11:00', acks)).toEqual([])
    expect(idle('11:31', acks)).toHaveLength(1)
  })
  it('leaves you alone during work, appointments and what you started, but not for a task you have not', () => {
    const now = at('15:30')
    expect(idleSince(day([], block()), settings, none, now)).toBeNull()
    expect(idleSince(day([], block({ kind: 'task', actualStart: at('15:00') })), settings, none, now)).toBeNull()
    expect(idleSince(day([], block({ kind: 'task', loose: true })), settings, none, now)).toBe(at('07:00'))
    expect(idleSince(day([]), settings, none, at('06:00'))).toBeNull()
    // you just ate: the wait starts from there
    const meal = block({ kind: 'meal', source: 'meal', done: true, start: at('15:25'), durationMin: 20 })
    expect(idleSince(day([meal]), settings, none, now)).toBe(now)
    expect(idleSince(day([meal]), settings, none, at('16:00'))).toBe(at('15:45'))
  })
})

it('offers tomorrow at night and the week on Sunday, until they are done', () => {
  const kinds = (d: string, t: string, s = settings) => dueAlerts(allAlerts(day([], undefined, d), { ...s, idleCheckMin: 0 }, none, at(t, d)), at(t, d), DEFAULT_ALERTS).map((a) => a.kind)
  expect(kinds(D, '20:59')).toEqual([])
  expect(kinds(D, '21:00')).toEqual(['night'])
  expect(kinds(D, '21:00', { ...settings, checkedDay: D })).toEqual([])
  expect(kinds('2026-12-27', '18:00')).toEqual(['week'])
  expect(kinds('2026-12-27', '18:00', { ...settings, plannedWeek: '2026-12-28' })).toEqual([])
})
