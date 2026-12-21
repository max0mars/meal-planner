// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { db } from './db'
import { seedIfEmpty } from './lib/seed'

const MIN = 60_000
const open = () =>
  render(
    <MemoryRouter initialEntries={['/now']}>
      <App />
    </MemoryRouter>,
  )
const card = async () => within(await screen.findByRole('region', { name: 'Now and next' }))
const add = (title: string, startOffsetMin: number, durationMin: number, over: Record<string, unknown> = {}) =>
  db.blocks.add({ id: title, title, kind: 'task', start: Date.now() + startOffsetMin * MIN, durationMin, source: 'local', ...over })

beforeAll(async () => {
  await seedIfEmpty()
})
beforeEach(async () => {
  await db.settings.update('settings', { onboarded: true })
  await db.blocks.clear()
})
afterEach(async () => {
  cleanup()
  await db.blocks.clear()
})

describe('the Now / Next card', () => {
  it('shows what you are doing with the time left in words and a bar, and what is next', async () => {
    await add('Write report', -10, 40)
    await add('Call Sam', 45, 15)
    open()
    expect(await (await card()).findByRole('heading', { name: 'Write report' })).toBeTruthy()
    expect((await card()).getByText(/^(29|30) min left$/)).toBeTruthy()
    const bar = (await card()).getByRole('progressbar', { name: 'Time left' })
    expect(Number(bar.getAttribute('aria-valuenow'))).toBeGreaterThan(70)
    expect((await card()).getByText(/Call Sam/)).toBeTruthy()
    expect((await card()).getByText(/starts in (44|45) min/)).toBeTruthy()
  })

  it('when nothing is on, shows the next block and when it starts', async () => {
    await add('Dentist', 90, 60)
    open()
    expect(await (await card()).findByText('Nothing on right now')).toBeTruthy()
    expect((await card()).getByRole('heading', { name: 'Next: Dentist' })).toBeTruthy()
    expect((await card()).getByText(/starts in 1 hr 30 min|starts in 1 hr 29 min/)).toBeTruthy()
    expect((await card()).getByRole('button', { name: /Start something/ })).toBeTruthy()
  })

  it('with nothing planned at all, still says something, and offers to plan or start', async () => {
    open()
    expect(await (await card()).findByText('Nothing planned')).toBeTruthy()
    expect((await card()).getByRole('link', { name: 'Plan my day' })).toBeTruthy()
    expect((await card()).getByRole('button', { name: /Start something/ })).toBeTruthy()
  })

  it('starts something in a few taps, and that is then what you are doing', async () => {
    open()
    fireEvent.click(await (await card()).findByRole('button', { name: /Start something/ }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Start something now' }))
    fireEvent.change(sheet.getByLabelText('What are you doing?'), { target: { value: 'Laundry' } })
    fireEvent.click(sheet.getByRole('button', { name: '45 min' }))
    fireEvent.click(sheet.getByRole('button', { name: 'Start now' }))
    expect(await (await card()).findByRole('heading', { name: 'Laundry' })).toBeTruthy()
    const stored = await db.blocks.filter((b) => b.title === 'Laundry').first()
    expect(stored).toMatchObject({ durationMin: 45, source: 'local' })
    expect(stored!.actualStart).toBeTruthy()
    expect(screen.getByText('Started Laundry.')).toBeTruthy()
  })

  it('offers what you started before, so starting it again is one tap', async () => {
    await add('Walk', -300, 30, { done: true })
    open()
    fireEvent.click(await (await card()).findByRole('button', { name: 'Walk' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Start something now' }))
    expect((sheet.getByLabelText('What are you doing?') as HTMLInputElement).value).toBe('Walk')
  })

  it('Done finishes it, moves on, and can be undone', async () => {
    await add('Write report', -10, 40)
    open()
    fireEvent.click(await (await card()).findByRole('button', { name: /Done/ }))
    await waitFor(async () => expect((await db.blocks.get('Write report'))!.done).toBe(true))
    expect(await screen.findByText('Marked Write report done.')).toBeTruthy()
    expect(await (await card()).findByText('Nothing planned')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await db.blocks.get('Write report'))!.done).toBeFalsy())
    expect(await (await card()).findByRole('heading', { name: 'Write report' })).toBeTruthy()
  })

  it('+5 and +15 give it more time, and Skip leaves it off, each with Undo', async () => {
    await add('Write report', -10, 40)
    open()
    fireEvent.click(await (await card()).findByRole('button', { name: '+15 min' }))
    await waitFor(async () => expect((await db.blocks.get('Write report'))!.durationMin).toBe(55))
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await db.blocks.get('Write report'))!.durationMin).toBe(40))
    fireEvent.click(await (await card()).findByRole('button', { name: '+5 min' }))
    await waitFor(async () => expect((await db.blocks.get('Write report'))!.durationMin).toBe(45))
    fireEvent.click(await (await card()).findByRole('button', { name: 'Skip' }))
    await waitFor(async () => expect((await db.blocks.get('Write report'))!.skipped).toBe(true))
    expect(await (await card()).findByText('Nothing planned')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    expect(await (await card()).findByRole('heading', { name: 'Write report' })).toBeTruthy()
  })

  it('a block you started that runs over says so calmly, offers more time or Done, and shows no alarm', async () => {
    const started = Date.now() - 50 * MIN
    await add('Write report', -50, 30, { actualStart: started })
    open()
    expect(await (await card()).findByText(/^Running over, (19|20|21) min$/)).toBeTruthy()
    expect((await card()).getByRole('button', { name: '+15 min' })).toBeTruthy()
    expect((await card()).getByRole('button', { name: /Done/ })).toBeTruthy()
    expect(document.querySelector('.countdown.over')).toBeTruthy()
    expect((await screen.findByRole('region', { name: 'Now and next' })).textContent).not.toMatch(/overdue|late|behind|missed/i)
  })

  it('a meal you planned to cook shows with a link to the cook screen instead of Done', async () => {
    const now = new Date()
    const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`
    const base = await db.recipes.add({ title: 'Chili', servings: 6, servingsPerMeal: 1, ingredients: [], steps: [], estMinutes: 90, actualMinutesHistory: [] })
    await db.settings.update('settings', { mealTimes: { breakfast: '08:00', lunch: '12:30', dinner: hhmm, snack: '15:30' } })
    const today = new Date().toLocaleDateString('en-CA')
    await db.batches.add({ recipeId: base, portions: 6, coastDays: 3, status: 'planned', plannedFor: today, remixPlan: [], createdOn: today })
    open()
    expect(await (await card()).findByRole('heading', { name: 'Cook Chili' })).toBeTruthy()
    expect((await card()).getByRole('link', { name: 'Open' }).getAttribute('href')).toBe('/cook')
    expect((await card()).queryByRole('button', { name: /Done/ })).toBeNull()
    await db.batches.clear()
    await db.recipes.delete(base)
    await db.settings.update('settings', { mealTimes: undefined })
  })
})

describe('learning how long things take', () => {
  it('Start stamps the real start, and Done then records the real time', async () => {
    await add('Write report', -5, 40)
    open()
    fireEvent.click(await (await card()).findByRole('button', { name: /Start/ }))
    await waitFor(async () => expect((await db.blocks.get('Write report'))!.actualStart).toBeTruthy())
    expect((await card()).queryByRole('button', { name: /^Start$/ })).toBeNull()
    fireEvent.click(await (await card()).findByRole('button', { name: /Done/ }))
    await waitFor(async () => expect((await db.blocks.get('Write report'))!.actualEnd).toBeTruthy())
  })
})
