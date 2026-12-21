// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { DEFAULT_SETTINGS, db } from './db'
import { addDays } from './lib/expiry'
import { todayIso } from './lib/pantry'
import { seedIfEmpty } from './lib/seed'
import { atTime } from './time/blocks'

const TOMORROW = addDays(todayIso(), 1)
const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )

beforeAll(async () => {
  await seedIfEmpty()
})
beforeEach(async () => {
  await db.blocks.clear()
  await db.settings.put({ ...DEFAULT_SETTINGS, onboarded: true })
})
afterEach(async () => {
  cleanup()
  await db.blocks.clear()
})

async function addTask(title: string, minutes?: number) {
  fireEvent.change(await screen.findByLabelText('What would you like to do?'), { target: { value: title } })
  if (minutes) fireEvent.click(screen.getByRole('button', { name: `${minutes} min` }))
  fireEvent.click(screen.getByRole('button', { name: /Add to the day/ }))
  await screen.findByText(title, { exact: false, selector: '.plan-title' })
}

describe('planning a day', () => {
  it('goes fixed, then flexible, then review, and saves the day with one tap', async () => {
    open(`/plan-day?date=${TOMORROW}`)
    expect(await screen.findByRole('heading', { name: 'Plan tomorrow' })).toBeTruthy()

    // 1. fixed: a meeting, and lunch and dinner are already ticked
    fireEvent.change(screen.getByLabelText('Add something at a set time'), { target: { value: 'Dentist' } })
    fireEvent.change(screen.getByLabelText('At'), { target: { value: '10:00' } })
    fireEvent.click(screen.getByRole('button', { name: /^Add$/ }))
    expect(screen.getByText('Dentist', { selector: '.plan-title' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Lunch/ }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('button', { name: /Breakfast/ }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: 'Next' }))

    // 2. flexible
    await addTask('Write report', 45)
    await addTask('Laundry', 30)
    fireEvent.click(screen.getByRole('button', { name: 'Suggest an order' }))

    // 3. review: everything in time order, tasks in the gaps
    expect(await screen.findByRole('button', { name: 'Looks good' })).toBeTruthy()
    const rows = [...document.querySelectorAll('.plan-item')].map((li) => li.querySelector('.plan-title')!.textContent!)
    expect(rows.some((r) => r.startsWith('Dentist'))).toBe(true)
    expect(rows.some((r) => r.startsWith('Write report'))).toBe(true)
    expect(rows.some((r) => r.startsWith('Lunch'))).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Looks good' }))

    await waitFor(async () => expect(await db.blocks.count()).toBe(5)) // dentist, lunch, dinner, two tasks
    const saved = await db.blocks.toArray()
    expect(saved.find((b) => b.title === 'Dentist')).toMatchObject({ kind: 'event', start: atTime(TOMORROW, '10:00'), durationMin: 60, source: 'local' })
    expect(saved.find((b) => b.title === 'Lunch')).toMatchObject({ kind: 'meal', start: atTime(TOMORROW, '12:30') })
    const report = saved.find((b) => b.title === 'Write report')!
    expect(report).toMatchObject({ kind: 'task', durationMin: 45 })
    // never on top of the dentist or either meal
    for (const t of saved.filter((b) => b.kind === 'task')) {
      for (const f of saved.filter((b) => b.kind !== 'task')) expect(t.start < f.start + f.durationMin * 60_000 && f.start < t.start + t.durationMin * 60_000).toBe(false)
    }
    expect(await screen.findByRole('heading', { name: 'Now' })).toBeTruthy()
  })

  it('offers what you took last time, and lets you override it', async () => {
    await db.blocks.add({ id: 'old', title: 'Emails', kind: 'task', start: Date.now() - 3 * 86_400_000, durationMin: 20, source: 'local', done: true })
    open(`/plan-day?date=${TOMORROW}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }))
    fireEvent.change(await screen.findByLabelText('What would you like to do?'), { target: { value: 'emails' } })
    expect(screen.getByText('Last time this took 20 min.')).toBeTruthy()
    expect(screen.getByRole('button', { name: '15 min' }).getAttribute('aria-pressed')).toBe('false')
    fireEvent.click(screen.getByRole('button', { name: '60 min' }))
    expect(screen.getByRole('button', { name: '60 min' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /Add to the day/ }))
    expect(await screen.findByText(/60 min/, { selector: '.plan-title *' })).toBeTruthy()
  })

  it('puts what does not fit to one side, offering tomorrow or drop, and carries it into the next plan', async () => {
    open(`/plan-day?date=${TOMORROW}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }))
    await addTask('Huge project', 90)
    for (let i = 0; i < 10; i++) await addTask(`Chunk ${i}`, 90)
    fireEvent.click(screen.getByRole('button', { name: 'Suggest an order' }))
    const box = await screen.findByRole('group', { name: 'Did not fit' })
    expect(within(box).getByText(/No problem/)).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/failed|error|too many/i)
    const first = within(box).getAllByRole('button', { name: 'Tomorrow' })[0]
    fireEvent.click(first)
    const carried = await waitFor(async () => {
      const s = (await db.settings.get('settings'))!.planCarryOver
      expect(s?.items).toHaveLength(1)
      return s!
    })
    expect(carried.date).toBe(addDays(TOMORROW, 1))
    fireEvent.click(within(box).getAllByRole('button', { name: 'Drop' })[0])
  })

  it('a task can be nudged later and moved to the end', async () => {
    open(`/plan-day?date=${TOMORROW}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }))
    await addTask('First', 30)
    await addTask('Second', 30)
    fireEvent.click(screen.getByRole('button', { name: 'Suggest an order' }))
    const time = (name: string) => screen.getByText(new RegExp(`^${name}`), { selector: '.plan-title' }).closest('li')!.querySelector('.plan-time')!.textContent
    await screen.findByRole('button', { name: 'Looks good' })
    const before = time('First')
    fireEvent.click(screen.getByRole('button', { name: 'Later: First' }))
    expect(time('First')).not.toBe(before)
    fireEvent.click(within(screen.getByText(/^First/, { selector: '.plan-title' }).closest('li')!).getByRole('button', { name: 'To the end' }))
    const order = [...document.querySelectorAll('.plan-item .plan-title')].map((e) => e.textContent!.split(' ')[0])
    expect(order.indexOf('First')).toBeGreaterThan(order.indexOf('Second'))
  })
})

describe('the planning prompt on Now', () => {
  it('shows when today is empty, can be dismissed, and stays away after that', async () => {
    await db.settings.update('settings', { planPromptTime: '23:59' }) // so only today is offered, whatever the time of day
    open('/now')
    const prompt = await screen.findByRole('group', { name: 'Plan today' })
    expect(within(prompt).getByRole('link', { name: /^Plan (today|tomorrow)$/ }).getAttribute('href')).toMatch(/^\/plan-day\?date=\d{4}-\d{2}-\d{2}$/)
    fireEvent.click(within(prompt).getByRole('button', { name: 'Not now' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: /^Plan (today|tomorrow)$/ })).toBeNull())
    cleanup()
    open('/now')
    await screen.findByRole('region', { name: 'Now and next' })
    expect(screen.queryByRole('group', { name: /^Plan (today|tomorrow)$/ })).toBeNull()
  })
})

describe('things changed', () => {
  it('re-flows only tasks ahead, and undoes', async () => {
    const now = Date.now()
    const day = todayIso(new Date(now))
    // far enough ahead that it is the same calendar day for most of the day; skip the check late at night
    if (new Date(now).getHours() >= 20) return
    await db.blocks.bulkAdd([
      { id: 'busy', title: 'Busy', kind: 'task', start: now - 10 * 60_000, durationMin: 60, source: 'local', actualStart: now - 10 * 60_000 },
      { id: 'later', title: 'Later task', kind: 'task', start: atTime(day, '21:30'), durationMin: 30, source: 'local' },
    ])
    open('/now')
    fireEvent.click(await screen.findByRole('button', { name: 'Things changed' }))
    await waitFor(async () => expect((await db.blocks.get('later'))!.start).toBeLessThan(atTime(day, '21:30')))
    expect((await db.blocks.get('busy'))!.start).toBe(now - 10 * 60_000)
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await db.blocks.get('later'))!.start).toBe(atTime(day, '21:30')))
  })
})
