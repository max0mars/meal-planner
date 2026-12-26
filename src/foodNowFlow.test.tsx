// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { DEFAULT_SETTINGS, db } from './db'
import { addDays } from './lib/expiry'
import { todayIso } from './lib/pantry'
import { seedIfEmpty } from './lib/seed'
import { seedBases } from './lib/seedBases'
import type { Leftover, Unit } from './types'

const TODAY = todayIso()

beforeAll(async () => {
  await seedIfEmpty()
  await seedBases()
})
beforeEach(async () => {
  await db.settings.update('settings', { onboarded: true })
})
afterEach(async () => {
  vi.useRealTimers()
  cleanup()
  for (const t of [db.leftovers, db.pantryItems, db.batches, db.staples, db.shopRuns, db.mealLogs]) await t.clear()
  const kept = await db.settings.get('settings')
  await db.settings.put({ ...DEFAULT_SETTINGS, basesVersion: kept?.basesVersion, baseSeedIds: kept?.baseSeedIds, onboarded: true })
})

const open = (path = '/food') =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
const recipe = async (seedId: string) => (await db.recipes.filter((r) => r.seedId === seedId).first())!
const food = async (name: string) => (await db.ingredients.where('name').equals(name).first())!
async function stock(name: string, qty: number, unit: Unit = 'g', expiresOn = addDays(TODAY, 20)) {
  const f = await food(name)
  return (await db.pantryItems.add({ ingredientId: f.id!, qty, unit, purchasedOn: TODAY, expiresOn, location: 'fridge' })) as string
}
async function chili(over: Partial<Leftover> = {}) {
  const base = await recipe('base:big-pot-chili')
  return (await db.leftovers.add({ recipeId: base.id, name: 'Big-pot chili', servingsLeft: 3, portionsTotal: 6, cookedOn: TODAY, expiresOn: addDays(TODAY, 2), location: 'fridge', ...over })) as string
}
const cards = () => [...document.querySelectorAll<HTMLElement>('.eat-card')]

describe('eating now', () => {
  it('is the first screen of the Food tab, and the day is the home screen', async () => {
    open('/')
    expect(await screen.findByRole('heading', { name: /^Today/ })).toBeTruthy()
    cleanup()
    open()
    expect(await screen.findByRole('heading', { name: 'What can I eat?' })).toBeTruthy()
    const tab = within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Food' })
    expect(tab.className).toContain('active')
    // four tabs, no more
    expect(within(screen.getByRole('navigation', { name: 'Main' })).getAllByRole('link').map((a) => a.textContent)).toEqual(['Today', 'Week', 'Food', 'Settings'])
    expect(within(screen.getByRole('navigation', { name: 'Food' })).getAllByRole('link').map((a) => a.textContent)).toEqual(['Eat now', 'Usual week', 'Kitchen', 'Cook', 'Shop'])
  })

  it('sends old addresses to their new places', async () => {
    open('/now')
    expect(await screen.findByRole('heading', { name: /^Today/ })).toBeTruthy()
    cleanup()
    open('/plan')
    expect(await screen.findByRole('heading', { name: 'This week' })).toBeTruthy()
    cleanup()
    open('/shopping')
    expect(await screen.findByRole('heading', { name: 'Shop' })).toBeTruthy()
  })

  it('says when there is nothing to eat, and offers a restock and a cook', async () => {
    open()
    expect(await screen.findByText(/Nothing ready to eat right now/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Restock' }).getAttribute('href')).toBe('/shop')
    expect(screen.getByText('No cooked food ready')).toBeTruthy()
  })

  it('puts cooked food first, and eating one logs it with an Undo', async () => {
    const id = await chili()
    open()
    await waitFor(() => expect(cards()).toHaveLength(1))
    expect(within(cards()[0]).getByText('Big-pot chili')).toBeTruthy()
    expect(within(cards()[0]).getByText('3 portions left')).toBeTruthy()
    expect(within(cards()[0]).getByText('Good for 2 days')).toBeTruthy()
    expect(screen.getByText('About 1½ days of food ready')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Eat one: Big-pot chili' }))
    expect(await screen.findByText('Logged Big-pot chili.')).toBeTruthy()
    await waitFor(async () => expect((await db.leftovers.get(id))!.servingsLeft).toBe(2))
    const [log] = await db.mealLogs.toArray()
    expect(log).toMatchObject({ kind: 'portion', label: 'Big-pot chili', servingsEaten: 1, date: TODAY })
    expect(log.kcal).toBeGreaterThan(100)

    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await db.leftovers.get(id))!.servingsLeft).toBe(3))
    expect(await db.mealLogs.count()).toBe(0)
  })

  it('eating the last portion clears it, and Undo brings it back', async () => {
    const id = await chili({ servingsLeft: 1 })
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Eat one: Big-pot chili' }))
    await waitFor(async () => expect(await db.leftovers.get(id)).toBeUndefined())
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await db.leftovers.get(id))!.servingsLeft).toBe(1))
  })

  it('offers a quick remix you have the extras for, which uses a portion and the extras', async () => {
    const id = await chili()
    const pasta = await stock('Wheat pasta', 500)
    await stock('Cheddar cheese', 200)
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Make it: Chili mac' }))
    expect(await screen.findByText('Logged Chili mac.')).toBeTruthy()
    await waitFor(async () => expect((await db.leftovers.get(id))!.servingsLeft).toBe(2))
    expect((await db.pantryItems.get(pasta))!.qty).toBe(420)
    // Undo puts both back
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await db.pantryItems.get(pasta))!.qty).toBe(500))
    expect((await db.leftovers.get(id))!.servingsLeft).toBe(3)
  })

  it('with nothing cooked, offers a plate you can put together', async () => {
    const yogurt = await stock('Greek yogurt (nonfat)', 500)
    await stock('Blueberries', 200)
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Have it: Yogurt bowl' }))
    await waitFor(async () => expect((await db.pantryItems.get(yogurt))!.qty).toBe(300))
    expect((await db.mealLogs.toArray())[0]).toMatchObject({ kind: 'plate', label: 'Yogurt bowl' })
  })

  it('offers to freeze food that has to be eaten today', async () => {
    const id = await chili({ expiresOn: TODAY })
    open()
    expect(await screen.findByText('Eat today')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Freeze 3' }))
    await waitFor(async () => expect((await db.leftovers.get(id))!.location).toBe('freezer'))
    // frozen food is not a suggestion, but it still counts as food ready
    await waitFor(() => expect(cards()).toHaveLength(0))
    expect(screen.getByText('About 1½ days of food ready')).toBeTruthy()
  })

  it('asks about food past its date: keep it a little longer, or toss it with an Undo', async () => {
    const id = await chili({ expiresOn: addDays(TODAY, -1) })
    open()
    const prompt = await screen.findByRole('group', { name: 'Big-pot chili is past its date' })
    fireEvent.click(within(prompt).getByRole('button', { name: 'Keep 2 more days' }))
    await waitFor(async () => expect((await db.leftovers.get(id))!.expiresOn).toBe(addDays(TODAY, 2)))
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Big-pot chili is past its date' })).toBeNull())

    await db.leftovers.update(id, { expiresOn: addDays(TODAY, -1) })
    fireEvent.click(within(await screen.findByRole('group', { name: 'Big-pot chili is past its date' })).getByRole('button', { name: 'Toss it' }))
    await waitFor(async () => expect(await db.leftovers.get(id)).toBeUndefined())
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect(await db.leftovers.get(id)).toBeTruthy())
  })

  it('suggests a batch or a mini-run when food runs low', async () => {
    await chili({ servingsLeft: 1 })
    open()
    const low = await screen.findByRole('group', { name: 'Food runs low' })
    expect(within(low).getByRole('link', { name: '3-day mini-run' }).getAttribute('href')).toBe('/shop?tier=mini')
  })

  it('nudges gently when you have not eaten for a while, only if you turned it on', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(`${TODAY}T18:00:00`))
    await chili()
    await db.mealLogs.add({ date: TODAY, at: new Date(`${TODAY}T12:30:00`).toISOString(), kind: 'out', servingsEaten: 1, kcal: 0, protein: 0 })
    open()
    await screen.findByText('Big-pot chili')
    expect(screen.queryByText(/since you last ate/)).toBeNull()
    cleanup()
    await db.settings.update('settings', { eatNudgeHours: 4 })
    open()
    expect(await screen.findByText(/It's been about 5 hours since you last ate/)).toBeTruthy()
  })

  it('logs "something else" in one tap', async () => {
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Something else' }))
    fireEvent.click(await screen.findByRole('button', { name: 'I ate something else' }))
    expect(await screen.findByText('Logged something else.')).toBeTruthy()
    expect((await db.mealLogs.toArray())[0]).toMatchObject({ kind: 'out' })
  })

  it('shows calories and protein only when you have turned them on', async () => {
    await chili()
    open()
    await screen.findByText('Big-pot chili')
    expect(screen.queryByText(/^Today: /)).toBeNull()
    cleanup()
    await db.settings.update('settings', { showNutrition: true })
    open()
    expect(await screen.findByText(/^Today: 0 of 3,000 kcal/)).toBeTruthy()
  })
})

describe('the first run', () => {
  it('asks for always-keep foods and a big cook on one screen, then offers the essentials list', async () => {
    await db.settings.update('settings', { onboarded: false })
    open()
    expect(await screen.findByRole('heading', { name: /get you fed/ })).toBeTruthy()
    const keep = screen.getByRole('group', { name: 'Foods to always have in' })
    expect(within(keep).getByRole('button', { name: 'Eggs' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(within(keep).getByRole('button', { name: 'Peanut butter' }))
    const cooks = screen.getByRole('group', { name: 'Big cooks you would make' })
    fireEvent.click(within(cooks).getAllByRole('button')[0])
    fireEvent.click(screen.getByRole('button', { name: 'Done: make my shopping list' }))

    expect(await screen.findByRole('heading', { name: 'Shop' })).toBeTruthy()
    await waitFor(async () => expect(await db.staples.count()).toBe(6))
    expect((await db.settings.get('settings'))!.onboarded).toBe(true)
    expect(await db.recipes.filter((r) => r.role === 'base' && r.rating === 'like').count()).toBe(1)
    // the essentials are what it suggests
    const essentials = (await screen.findAllByRole('listitem')).find((li) => li.textContent?.includes('Zero-prep essentials'))!
    expect(within(essentials).getByText('Recommended')).toBeTruthy()
  })

  it('can be skipped', async () => {
    await db.settings.update('settings', { onboarded: false })
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Skip for now' }))
    expect(await screen.findByRole('heading', { name: 'What can I eat?' })).toBeTruthy()
    expect(await db.staples.count()).toBe(0)
  })
})
