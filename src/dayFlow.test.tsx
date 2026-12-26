// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import App from './App'
import { db } from './db'
import { setDevice } from './lib/device'
import { seedIfEmpty } from './lib/seed'
import { seedBases } from './lib/seedBases'
import { atTime } from './time/blocks'
import { addPinned, addTask } from './time/taskEdit'

const D = '2026-12-26' // Saturday
const at = (t: string, d = D) => atTime(d, t)
const open = (path = '/today') => render(<MemoryRouter initialEntries={[path]}><App /></MemoryRouter>)
const time = (t: string, d = D) => vi.setSystemTime(at(t, d))
const now = () => within(screen.getByRole('region', { name: 'Now' }))

beforeAll(async () => {
  await seedIfEmpty()
  await seedBases()
})
beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['Date'] })
  time('10:02')
  localStorage.clear()
  setDevice({ wall: false })
  await Promise.all([db.tasks, db.blocks, db.routines, db.inbox, db.acks, db.usualMeals, db.mealPlans, db.batches, db.mealLogs, db.leftovers].map((t) => t.clear()))
  await db.settings.update('settings', { onboarded: true, idleCheckMin: 0, weeklyBatch: undefined, planSlots: ['lunch', 'dinner'], checkedDay: undefined, plannedWeek: undefined })
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

describe('Today', () => {
  it('adds something in three taps, picks its time, and runs it to Done with every step undoable', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }))
    const sheet = within(await screen.findByRole('dialog'))
    fireEvent.change(sheet.getByLabelText('What?'), { target: { value: 'Laundry' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Morning' }))
    expect(await screen.findByRole('heading', { name: 'Laundry' })).toBeTruthy()
    fireEvent.click(now().getByRole('button', { name: 'Start' }))
    fireEvent.click(await now().findByRole('button', { name: 'More time' }))
    await waitFor(async () => expect((await db.blocks.toArray())[0]).toMatchObject({ durationMin: 45, actualStart: at('10:02') }))
    fireEvent.click(now().getByRole('button', { name: 'Done' }))
    expect(await screen.findByText('Done today (1)')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await db.blocks.toArray())[0].done).toBeFalsy())
  })

  it('can start something straight away', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }))
    const sheet = within(await screen.findByRole('dialog'))
    fireEvent.change(sheet.getByLabelText('What?'), { target: { value: 'Dishes' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Start now' }))
    await waitFor(async () => expect(await db.blocks.toArray()).toMatchObject([{ title: 'Dishes', start: at('10:02'), actualStart: at('10:02') }]))
    expect(await db.tasks.count()).toBe(0)
  })

  it('shows the meal at mealtime: eating it logs it, and a swap is for today only', async () => {
    const r = (await db.recipes.filter((x) => x.role === 'plate').toArray())[0]
    await db.usualMeals.put({ id: '6:lunch', choice: { kind: 'recipe', recipeId: r.id }, backups: [{ kind: 'text', text: 'Cereal' }] })
    time('12:31')
    open()
    expect(await screen.findByRole('heading', { name: r.title })).toBeTruthy()
    fireEvent.click(now().getByRole('button', { name: /Swap/ }))
    fireEvent.click(await within(await screen.findByRole('dialog')).findByRole('button', { name: /Cereal/ }))
    expect(await screen.findByRole('heading', { name: 'Cereal' })).toBeTruthy()
    expect((await db.usualMeals.get('6:lunch'))!.choice).toEqual({ kind: 'recipe', recipeId: r.id })
    fireEvent.click(now().getByRole('button', { name: /Ate it/ }))
    await waitFor(async () => expect(await db.mealLogs.toArray()).toMatchObject([{ label: 'Cereal' }]))
    expect((await db.mealPlans.get(`${D}:lunch`))!.status).toBe('eaten')
  })

  it('an important reminder stays until tapped, and tapping it is shared with the other screens', async () => {
    await addPinned({ title: 'Dentist', kind: 'event', start: at('10:10'), durationMin: 30 })
    open()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('Dentist starts in')
    fireEvent.click(within(alert).getByRole('button', { name: 'Got it' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
    expect(await db.acks.count()).toBe(1)
  })

  it('asks what you are doing when nothing has been started for a while', async () => {
    await db.settings.update('settings', { idleCheckMin: 45 })
    open()
    fireEvent.click(await within(await screen.findByRole('alert')).findByRole('button', { name: 'Resting' }))
    await waitFor(async () => expect(await db.blocks.toArray()).toMatchObject([{ title: 'Resting', kind: 'free', actualStart: at('10:02'), auto: true }]))
  })
})

describe('the night before', () => {
  it('offers what is left for tomorrow, this week, or dropping, then is done for the night', async () => {
    await addTask({ title: 'Shelf', date: '2026-12-25' })
    await addTask({ title: 'Taxes', date: D, part: 'night' })
    await addTask({ title: 'Old idea', date: '2026-12-24' })
    time('21:05')
    open()
    fireEvent.click(await screen.findByRole('link', { name: 'Quick look at tomorrow' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Tomorrow: Shelf' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Later this week: Taxes' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Drop: Old idea' }))
    await waitFor(() => expect(screen.queryByRole('list', { name: 'Still want to?' })).toBeNull())
    const tasks = new Map((await db.tasks.toArray()).map((t) => [t.title, t]))
    expect(tasks.get('Shelf')).toMatchObject({ date: '2026-12-27' })
    expect(tasks.get('Taxes')!.date).toBeUndefined()
    expect(document.body.textContent).not.toMatch(/overdue|missed|late\b/i)
    fireEvent.click(screen.getByRole('button', { name: 'Looks good' }))
    expect(await screen.findByRole('heading', { name: /^Today/ })).toBeTruthy()
    expect((await db.settings.get('settings'))!.checkedDay).toBe(D)
  })
})

describe('the week', () => {
  it('plans next week: keep something for the week, tap it onto a day, and finish', async () => {
    open('/week?next=1')
    fireEvent.click(await screen.findByRole('button', { name: 'Add to the week' }))
    let sheet = within(await screen.findByRole('dialog'))
    fireEvent.change(sheet.getByLabelText('What?'), { target: { value: 'Haircut' } })
    fireEvent.click(sheet.getByRole('button', { name: 'Add to the week' }))
    const tray = within(await screen.findByRole('region', { name: 'Sometime this week' }))
    await waitFor(async () => expect(await db.tasks.toArray()).toMatchObject([{ week: '2026-12-28' }]))
    fireEvent.click(await tray.findByRole('button', { name: 'Haircut' }))
    sheet = within(await screen.findByRole('dialog'))
    fireEvent.click(sheet.getByRole('button', { name: 'Tuesday' }))
    await waitFor(async () => expect((await db.tasks.toArray())[0].date).toBe('2026-12-29'))
    fireEvent.click(screen.getByRole('button', { name: "That's the week" }))
    await screen.findByRole('heading', { name: /^Today/ })
    expect((await db.settings.get('settings'))!.plannedWeek).toBe('2026-12-28')
  })

  it('dragging moves between days', async () => {
    await addTask({ title: 'Haircut', date: '2026-12-28', part: 'evening' })
    open('/week?next=1')
    const store: Record<string, string> = {}
    const dataTransfer = { setData: (k: string, v: string) => (store[k] = v), getData: (k: string) => store[k] }
    fireEvent.dragStart((await screen.findByText('Haircut')).closest('li')!, { dataTransfer })
    const thursday = screen.getAllByRole('region').find((r) => within(r).queryByRole('heading', { name: /^Thursday/ }))!
    fireEvent.drop(thursday, { dataTransfer })
    await waitFor(async () => expect((await db.tasks.toArray())[0]).toMatchObject({ date: '2026-12-31', part: 'evening' }))
  })
})

describe('the usual week', () => {
  it('suggests a whole week with a batch, puts the cook on the calendar, and shops for it', async () => {
    open('/meals')
    fireEvent.click(await screen.findByRole('button', { name: 'Suggest a week' }))
    await waitFor(async () => expect(await db.usualMeals.count()).toBe(14))
    await waitFor(async () => expect(await db.batches.toArray()).toMatchObject([{ id: expect.stringMatching(/^weekly:/), plannedFor: '2026-12-27', status: 'planned' }]))
    fireEvent.click(await screen.findByRole('link', { name: 'Shopping list' }))
    const card = (await screen.findAllByRole('listitem')).find((li) => li.textContent?.includes('This week’s meals'))!
    expect(within(card).getByText('Recommended')).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: 'Make this week’s list' }))
    await waitFor(async () => expect((await db.shopRuns.toArray()).at(-1)!.items.length).toBeGreaterThan(3))
  })

  it('a meal can be changed, with a backup', async () => {
    await db.usualMeals.put({ id: '1:lunch', choice: { kind: 'text', text: 'Soup' }, backups: [] })
    open('/meals')
    fireEvent.click(await within(await screen.findByRole('region', { name: 'Monday' })).findByRole('button', { name: /Soup/ }))
    const sheet = within(await screen.findByRole('dialog'))
    fireEvent.click(sheet.getByRole('button', { name: 'Add a backup' }))
    fireEvent.click(await sheet.findByRole('button', { name: /Takeout/ }))
    await waitFor(async () => expect((await db.usualMeals.get('1:lunch'))!.backups).toHaveLength(1))
    expect((await db.usualMeals.get('1:lunch'))!.choice).toEqual({ kind: 'text', text: 'Soup' })
  })
})

describe('a wall screen', () => {
  it('is set up by opening /display, and types with its own keyboard', async () => {
    open('/display')
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }))
    const input = within(await screen.findByRole('dialog')).getByLabelText('What?') as HTMLInputElement
    fireEvent.focusIn(input)
    const keys = within(await screen.findByRole('group', { name: 'Keyboard' }))
    for (const k of ['h', 'i', 'Space', 'u', 'x', 'Backspace', 'p']) fireEvent.click(keys.getByRole('button', { name: k }))
    expect(input.value).toBe('Hi up')
  })
  it('has no keyboard on other devices', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Add' }))
    fireEvent.focusIn(within(await screen.findByRole('dialog')).getByLabelText('What?'))
    expect(screen.queryByRole('group', { name: 'Keyboard' })).toBeNull()
  })
})
