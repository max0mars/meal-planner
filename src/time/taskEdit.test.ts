import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db, withDefaults } from '../db'
import { addDays } from '../lib/expiry'
import { atTime, dayBounds } from './blocks'
import { buildDays, unfinished, weekTray, type DayData } from './buildDay'
import { isSyncable } from './googleCalendar'
import { applyTemplate, saveTemplate } from './templates'
import { addPinned, addTask, dropItem, editItem, extendItem, finishItem, moveCarryOver, moveItem, pinItem, startItem, unpinItem } from './taskEdit'

const D = '2026-12-26' // Saturday
const at = (t: string, d = D) => atTime(d, t)
const NOW = at('09:02')

async function data(): Promise<DayData> {
  const blocks = await db.blocks.toArray()
  return {
    blocks, history: [...blocks].reverse(), tasks: await db.tasks.toArray(), routines: await db.routines.toArray(), usual: [], plans: [], portions: [], batches: [], recipes: [], logs: [],
    settings: withDefaults(await db.settings.get('settings')), calendar: [],
  }
}
const today = async (now = NOW, date = D) => buildDays([date], await data(), now)[0]
const get = async (title: string, now = NOW) => (await today(now)).blocks.find((b) => b.title === title)!
const clock = (ms: number) => new Date(ms).toTimeString().slice(0, 5)

beforeEach(() => Promise.all([db.blocks.clear(), db.tasks.clear(), db.routines.clear(), db.settings.clear(), db.inbox.clear(), db.weekTemplates.clear()]))

describe('a loose task', () => {
  it('has a time without one being saved, and shifts when something is added', async () => {
    await addTask({ title: 'Laundry', date: D, part: 'afternoon' })
    expect(clock((await get('Laundry')).start)).toBe('12:00')
    expect(await db.tasks.toArray()).not.toHaveProperty('0.start')
    expect(await db.blocks.count()).toBe(0)
    await addPinned({ title: 'Dentist', kind: 'event', start: at('12:15'), durationMin: 45 })
    expect(clock((await get('Laundry')).start)).toBe('13:10')
  })
  it('becomes a real block when started, is timed, stays out of the calendar, and Undo puts it back', async () => {
    await addTask({ title: 'Laundry', date: D, part: 'morning' })
    const before = await db.tasks.toArray()
    const edit = await startItem(await get('Laundry'), NOW)
    expect(await db.tasks.count()).toBe(0)
    const [b] = await db.blocks.toArray()
    expect(b).toMatchObject({ title: 'Laundry', start: NOW, actualStart: NOW, auto: true })
    expect(b).not.toHaveProperty('loose')
    expect(isSyncable(b)).toBe(false)
    await edit!.undo()
    expect(await db.blocks.count()).toBe(0)
    expect((await db.tasks.toArray())[0]).toMatchObject({ ...before[0], updatedAt: expect.any(Number) })
  })
  it('can be ticked off without starting, and never ends in the future', async () => {
    await addTask({ title: 'Bins', date: D, part: 'night' })
    await finishItem(await get('Bins'), NOW)
    const [b] = await db.blocks.toArray()
    expect(b).toMatchObject({ done: true, actualEnd: NOW })
    expect(b.start).toBeLessThan(NOW)
    expect(b.actualStart).toBeUndefined() // so it is not mistaken for how long it takes
  })
  it('stays put once pinned, goes to the calendar, and can be let go again', async () => {
    await addTask({ title: 'Call', date: D, part: 'morning' })
    await pinItem(await get('Call'), at('16:00'))
    const pinned = await get('Call')
    expect(clock(pinned.start)).toBe('16:00')
    expect(pinned.loose).toBeUndefined()
    expect(isSyncable(pinned)).toBe(true)
    await unpinItem(pinned)
    expect(await db.blocks.count()).toBe(0)
    expect(await get('Call')).toMatchObject({ loose: true, part: 'morning' })
  })
  it('moves to another day or the week, keeping its part of the day, and can be dropped', async () => {
    await addTask({ title: 'Shelf', date: D, part: 'evening' })
    await moveItem(await get('Shelf'), { date: '2026-12-27' })
    expect((await db.tasks.toArray())[0]).toMatchObject({ date: '2026-12-27', part: 'evening' })
    const b = (await today(NOW, '2026-12-27')).blocks.find((x) => x.title === 'Shelf')!
    await moveItem(b, { week: '2026-12-28' })
    expect(weekTray(await db.tasks.toArray(), '2026-12-28', D).map((t) => t.title)).toEqual(['Shelf'])
    // a week that went by hands its tasks on
    expect(weekTray(await db.tasks.toArray(), '2027-01-04', '2027-01-05').map((t) => t.title)).toEqual(['Shelf'])
    const drop = await dropItem(b)
    expect(weekTray(await db.tasks.toArray(), '2026-12-28', D)).toEqual([])
    await drop!.undo()
    expect(weekTray(await db.tasks.toArray(), '2026-12-28', D)).toHaveLength(1)
  })
  it('an appointment moved to another day keeps its time', async () => {
    await addPinned({ title: 'Dentist', kind: 'event', start: at('15:00'), durationMin: 30 })
    await moveItem(await get('Dentist'), { date: '2026-12-28' })
    expect((await db.blocks.toArray())[0].start).toBe(at('15:00', '2026-12-28'))
  })
  it('takes as long as it usually does', async () => {
    await db.blocks.add({ id: 'old', title: 'Emails', kind: 'task', start: at('09:00', '2026-12-20'), durationMin: 20, source: 'local', done: true })
    await addTask({ title: 'emails', date: D, part: 'morning' })
    expect((await get('emails')).durationMin).toBe(20)
  })
  it('more time counts from now once it has run over', async () => {
    await addTask({ title: 'Tidy', date: D, part: 'morning', durationMin: 15 })
    await startItem(await get('Tidy'), NOW)
    await extendItem(await get('Tidy', at('09:40')), 15, at('09:40'))
    const b = await get('Tidy', at('09:40'))
    expect(clock(b.start + b.durationMin * 60_000)).toBe('09:55')
  })
})

describe('routines', () => {
  const add = (over = {}) => db.routines.add({ id: 'r', title: 'Meds', durationMin: 5, kind: 'routine', anchor: '2026-12-01', active: true, ...over })
  it('show on every day they are due on any screen, with nothing stored until something happens to one', async () => {
    await add({ time: '10:00' })
    expect(clock((await get('Meds')).start)).toBe('10:00')
    expect(await db.blocks.count()).toBe(0)
    await finishItem(await get('Meds'), NOW)
    expect(await db.blocks.toArray()).toMatchObject([{ id: `routine:r:${D}`, done: true }])
    expect((await today()).blocks.filter((b) => b.title === 'Meds')).toHaveLength(1)
    expect((await today(NOW, '2026-12-27')).blocks.find((b) => b.title === 'Meds')!.done).toBeFalsy()
  })
  it('with only a part of the day get a time, and skipping one leaves the rest', async () => {
    await add({ part: 'evening' })
    expect(await get('Meds')).toMatchObject({ loose: true, start: at('17:00') })
    const edit = await dropItem(await get('Meds'))
    expect(await get('Meds')).toBeUndefined()
    expect((await today(NOW, '2026-12-27')).blocks).toHaveLength(1)
    await edit!.undo()
    expect(await get('Meds')).toBeTruthy()
  })
  it('with a set time, skipping one takes it off that day only', async () => {
    await add({ time: '10:00' })
    await dropItem(await get('Meds'))
    expect(await get('Meds')).toBeUndefined()
    expect((await today(NOW, '2026-12-27')).blocks).toHaveLength(1)
  })
  it('can be made important or longer for one day', async () => {
    await add({ part: 'evening' })
    await editItem(await get('Meds'), { durationMin: 30 })
    expect(await get('Meds')).toMatchObject({ durationMin: 30, routineId: 'r' })
    expect((await db.routines.get('r'))!.durationMin).toBe(5)
  })
})

it('what did not get done is gathered up: tasks, but not routines or appointments', async () => {
  await addTask({ title: 'Old loose', date: '2026-12-24' })
  await addTask({ title: 'Routine', date: '2026-12-24', routineId: 'r' })
  await addPinned({ title: 'Old pinned', start: at('10:00', '2026-12-25'), durationMin: 30 })
  await addPinned({ title: 'Old meeting', kind: 'event', start: at('10:00', '2026-12-25'), durationMin: 30 })
  const u = unfinished(await data(), NOW)
  expect([...u.tasks, ...u.blocks].map((x) => x.title)).toEqual(['Old loose', 'Old pinned'])
})

it('work is a block of its own, and tasks go around it', async () => {
  const monday = '2026-12-28'
  await db.settings.put({ ...withDefaults(null), commuteMin: 30 })
  await addTask({ title: 'Shop', date: monday, part: 'afternoon' })
  const d = await today(NOW, monday)
  expect(d.blocks.map((b) => [b.title, clock(b.start)])).toEqual([['Work', '09:00'], ['Shop', '17:00']])
  expect(d.blocks[0].prepMin).toBe(30)
})

it('tasks put off by the old planner are carried over once', async () => {
  await db.settings.put({ ...withDefaults(null), planCarryOver: { date: D, items: [{ title: 'Taxes', durationMin: 60, kind: 'task' }] } })
  await moveCarryOver()
  await moveCarryOver()
  expect(await db.tasks.toArray()).toMatchObject([{ title: 'Taxes', date: D, durationMin: 60, status: 'open' }])
})

it('a saved week can be added to another one', async () => {
  const from = '2026-12-21'
  await addTask({ title: 'Gym', date: '2026-12-22', part: 'morning' })
  await addTask({ title: 'Any day', week: from })
  await addPinned({ title: 'Class', kind: 'event', start: at('18:00', '2026-12-23'), durationMin: 60 })
  await saveTemplate('Normal', from)
  await Promise.all([db.tasks.clear(), db.blocks.clear()])
  const to = '2099-12-07' // a Monday well ahead, so no day of it has gone by
  const [t] = await db.weekTemplates.toArray()
  const edit = await applyTemplate(t, to)
  expect((await db.tasks.toArray()).map((x) => [x.title, x.date, x.week, x.part]).sort()).toEqual([['Any day', undefined, to, undefined], ['Gym', addDays(to, 1), undefined, 'morning']])
  expect((await db.blocks.toArray())[0]).toMatchObject({ title: 'Class', start: atTime(addDays(to, 2), '18:00') })
  expect(dayBounds(to).start).toBeLessThan((await db.blocks.toArray())[0].start)
  await edit.undo()
  expect(await db.tasks.count()).toBe(0)
  expect(await db.blocks.count()).toBe(0)
})
