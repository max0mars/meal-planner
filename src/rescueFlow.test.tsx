// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { DEFAULT_SETTINGS, db } from './db'
import { addDays } from './lib/expiry'
import { todayIso } from './lib/pantry'
import { FREEZER_DAYS } from './lib/portions'
import { seedIfEmpty } from './lib/seed'
import { seedBases } from './lib/seedBases'
import type { Unit } from './types'

const TODAY = todayIso()

beforeAll(async () => {
  await seedIfEmpty()
  await seedBases()
})
beforeEach(async () => {
  await db.settings.update('settings', { onboarded: true })
})
afterEach(async () => {
  cleanup()
  for (const t of [db.leftovers, db.pantryItems, db.batches, db.staples, db.shopRuns, db.mealLogs]) await t.clear()
  const kept = await db.settings.get('settings')
  await db.settings.put({ ...DEFAULT_SETTINGS, basesVersion: kept?.basesVersion, baseSeedIds: kept?.baseSeedIds, onboarded: true })
})

const open = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <App />
    </MemoryRouter>,
  )
const recipe = async (seedId: string) => (await db.recipes.filter((r) => r.seedId === seedId).first())!
const food = async (name: string) => (await db.ingredients.where('name').equals(name).first())!
async function stock(name: string, qty: number, unit: Unit = 'g', expiresOn = addDays(TODAY, 20)) {
  return (await db.pantryItems.add({ ingredientId: (await food(name)).id!, qty, unit, purchasedOn: TODAY, expiresOn, location: 'fridge' })) as string
}
async function waitingChili() {
  const chili = await recipe('base:big-pot-chili')
  return (await db.batches.add({ recipeId: chili.id!, portions: 6, coastDays: 3, status: 'planned', plannedFor: addDays(TODAY, -2), remixPlan: [], createdOn: addDays(TODAY, -4) })) as string
}

describe('a batch that did not get cooked', () => {
  it('waits without fuss: "Later" just clears the date', async () => {
    const id = await waitingChili()
    open('/food')
    const prompt = await screen.findByRole('group', { name: 'Big-pot chili is still waiting' })
    expect(within(prompt).getByText(/No problem/)).toBeTruthy()
    fireEvent.click(within(prompt).getByRole('button', { name: 'Later' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: 'Big-pot chili is still waiting' })).toBeNull())
    const later = await db.batches.get(id)
    expect(later?.status).toBe('planned')
    expect(later?.plannedFor).toBeUndefined()
    // still planned, so Cook still shows it
    cleanup()
    open('/cook')
    expect(await screen.findByRole('group', { name: 'Planned: Big-pot chili' })).toBeTruthy()
  })

  it('"Cook today" moves it to today', async () => {
    const id = await waitingChili()
    open('/food')
    fireEvent.click(within(await screen.findByRole('group', { name: 'Big-pot chili is still waiting' })).getByRole('button', { name: 'Cook today' }))
    await waitFor(() => expect(screen.queryByRole('group', { name: /still waiting/ })).toBeNull())
    expect((await db.batches.get(id))?.plannedFor).toBe(TODAY)
  })

  it('"Not happening" drops it and shows what you can make from what is left', async () => {
    const id = await waitingChili()
    // bought for the chili, some of it now going off
    await stock('Ground beef (80/20)', 500, 'g', addDays(TODAY, 1))
    await stock('Kidney beans', 800)
    await stock('Eggs', 6, 'piece')
    await stock('Whole wheat bread', 8, 'piece')
    await stock('Butter', 250)
    open('/food')
    fireEvent.click(within(await screen.findByRole('group', { name: 'Big-pot chili is still waiting' })).getByRole('button', { name: 'Not happening' }))

    const sheet = await screen.findByRole('dialog', { name: 'Something else' })
    expect(within(sheet).getByRole('heading', { name: 'Plans fell apart?' })).toBeTruthy()
    expect((await db.batches.get(id))?.status).toBe('dropped')

    // a plate you have everything for, made in one tap
    const eggs = within(sheet).getByRole('link', { name: 'Eggs on toast' }).closest('li')!
    expect(within(eggs).getByText('Nothing to buy')).toBeTruthy()
    // a quick base that uses up the mince before it turns
    const mince = within(sheet).getAllByText(/Uses up .*ground beef/)[0].closest('li')!
    expect(within(mince).getByRole('link', { name: 'Batch cook' }).getAttribute('href')).toMatch(/^\/cook\/batch\?recipe=[^&]+$/)

    fireEvent.click(within(eggs).getByRole('button', { name: 'Make it' }))
    expect(await screen.findByText('Logged Eggs on toast.')).toBeTruthy()
    expect(await db.mealLogs.count()).toBe(1)
  })
})

describe('cooked food in the kitchen', () => {
  it('lists portions with how long they keep, and can freeze, thaw and toss them, with an Undo', async () => {
    const dal = await recipe('base:lentil-dal')
    const id = (await db.leftovers.add({ recipeId: dal.id, name: 'Easy lentil dal', servingsLeft: 3, portionsTotal: 6, cookedOn: addDays(TODAY, -2), expiresOn: addDays(TODAY, 1), location: 'fridge' })) as string
    open('/kitchen')
    expect(await screen.findByRole('heading', { name: /Cooked food/ })).toBeTruthy()
    const row = screen.getByText('Easy lentil dal').closest('li')!
    expect(within(row).getByText('3 portions')).toBeTruthy()
    expect(within(row).getByText('Eat by tomorrow')).toBeTruthy()

    fireEvent.click(within(row).getByRole('button', { name: 'Freeze Easy lentil dal' }))
    await waitFor(async () => expect((await db.leftovers.get(id))?.location).toBe('freezer'))
    expect((await db.leftovers.get(id))?.expiresOn).toBe(addDays(TODAY, FREEZER_DAYS))
    expect(await screen.findByText('In the freezer')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Eat one: Easy lentil dal' })).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'Move Easy lentil dal to the fridge' }))
    await waitFor(async () => expect((await db.leftovers.get(id))?.location).toBe('fridge'))

    fireEvent.click(await screen.findByRole('button', { name: 'Toss Easy lentil dal' }))
    await waitFor(async () => expect(await db.leftovers.get(id)).toBeUndefined())
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await db.leftovers.get(id))?.servingsLeft).toBe(3))
  })

  it('a food can be marked as always kept in, and then goes on the essentials list when it runs low', async () => {
    await stock('Cheddar cheese', 200)
    open('/kitchen')
    fireEvent.click((await screen.findByText('Cheddar cheese')).closest('button')!)
    const box = screen.getByRole('checkbox', { name: /Always keep some in/ })
    fireEvent.click(box)
    await waitFor(async () => expect(await db.staples.get((await food('Cheddar cheese')).id!)).toMatchObject({ keepQty: 200, unit: 'g' }))
    expect(await screen.findByText(/Always keep in:/)).toBeTruthy()
    expect(screen.getByText(/Always keep in:/).closest('p')!.textContent).toContain('Cheddar cheese')

    // run low, and Shop picks it up
    const item = (await db.pantryItems.toArray())[0]
    await db.pantryItems.update(item.id!, { qty: 50 })
    cleanup()
    open('/shop')
    const essentials = (await screen.findByText('Zero-prep essentials')).closest('li')!
    expect(within(essentials).getByText('1 item')).toBeTruthy()
  })

  it('the always-keep list can be changed in one place', async () => {
    await db.staples.put({ ingredientId: (await food('Eggs')).id!, keepQty: 12, unit: 'piece' })
    open('/kitchen')
    fireEvent.click(await screen.findByRole('button', { name: 'Change' }))
    const sheet = await screen.findByRole('dialog', { name: 'Always keep in' })
    fireEvent.click(await within(sheet).findByRole('button', { name: 'Stop keeping Eggs' }))
    await waitFor(async () => expect(await db.staples.count()).toBe(0))
  })
})
