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
const food = async (name: string) => (await db.ingredients.where('name').equals(name).first())!
const keep = async (name: string, keepQty: number, unit: Unit) => db.staples.put({ ingredientId: (await food(name)).id!, keepQty, unit })
const tier = (label: string) => screen.getByText(label).closest('li')!
const row = (name: string) => screen.getByText(name).closest('button')!

describe('choosing a restock tier', () => {
  it('offers three kinds of trip, says what each covers, and recommends one', async () => {
    await keep('Eggs', 12, 'piece')
    await keep('Whole wheat bread', 1, 'piece')
    open('/shop')
    expect(await screen.findByText('What kind of trip is it?')).toBeTruthy()
    expect(within(tier('Zero-prep essentials')).getByText('2 items')).toBeTruthy()
    expect(within(tier('3-day mini-run')).getByText(/\d+ items/)).toBeTruthy()
    // no batch is planned, so its run points you to planning one instead
    const batch = tier('Batch cook run')
    expect(within(batch).getByText(/Plan a batch cook first/)).toBeTruthy()
    expect(within(batch).getByRole('link', { name: 'Plan one' }).getAttribute('href')).toBe('/cook/batch')
    expect(within(batch).queryByRole('button')).toBeNull()
    // with nothing cooked, a few days of easy food is the suggestion
    expect(within(tier('3-day mini-run')).getByText('Recommended')).toBeTruthy()
    expect(screen.queryByText(/Choose them in the kitchen/)).toBeNull()
  })

  it('recommends the batch run once a batch is planned, and a link can ask for another tier', async () => {
    const chili = (await db.recipes.filter((r) => r.seedId === 'base:big-pot-chili').first())!
    await db.batches.add({ recipeId: chili.id!, portions: 6, coastDays: 3, status: 'planned', remixPlan: [], createdOn: TODAY })
    open('/shop')
    expect(within(await waitFor(() => tier('Batch cook run'))).getByText('Recommended')).toBeTruthy()
    cleanup()
    open('/shop?tier=mini')
    expect(within(await waitFor(() => tier('3-day mini-run'))).getByText('Recommended')).toBeTruthy()
  })

  it('points you to your always-keep foods when there are none yet', async () => {
    open('/shop')
    expect(await screen.findByRole('link', { name: 'Choose them in the kitchen' })).toBeTruthy()
    expect(within(tier('Zero-prep essentials')).getByText('Nothing needed')).toBeTruthy()
    expect(within(tier('Zero-prep essentials')).getByRole('button').hasAttribute('disabled')).toBe(true)
  })
})

describe('shopping a list', () => {
  it('ticks things off, then puts what you bought in the kitchen', async () => {
    await keep('Eggs', 12, 'piece')
    await keep('Spinach', 200, 'g')
    await keep('Rolled oats', 500, 'g')
    open('/shop')
    fireEvent.click(await screen.findByRole('button', { name: 'Make the zero-prep essentials list' }))
    expect(await screen.findByText('Zero-prep essentials: 0 of 3 in the basket')).toBeTruthy()
    // grouped by aisle, with why it is on the list
    expect(screen.getByRole('heading', { name: 'Vegetables' })).toBeTruthy()
    expect(within(row('Spinach')).getByText('Keep stocked')).toBeTruthy()
    // food that goes off fast says so
    expect(within(row('Spinach')).getByText('Use first: buy small')).toBeTruthy()
    expect(within(row('Rolled oats')).queryByText(/Use first/)).toBeNull()

    fireEvent.click(row('Eggs'))
    fireEvent.click(row('Spinach'))
    await waitFor(() => expect(screen.getByText('Zero-prep essentials: 2 of 3 in the basket')).toBeTruthy())
    expect(row('Eggs').getAttribute('aria-pressed')).toBe('true')
    // untick
    fireEvent.click(row('Spinach'))
    await waitFor(() => expect(screen.getByText('Zero-prep essentials: 1 of 3 in the basket')).toBeTruthy())
    fireEvent.click(row('Spinach'))
    await waitFor(() => expect(screen.getByText('Zero-prep essentials: 2 of 3 in the basket')).toBeTruthy())

    fireEvent.click(screen.getByRole('button', { name: 'Done shopping' }))
    expect(await screen.findByText(/Put 2 things in your kitchen/)).toBeTruthy()
    const bought = await db.pantryItems.toArray()
    const eggs = (await food('Eggs')).id
    expect(bought.map((p) => p.ingredientId).sort()).toEqual([eggs, (await food('Spinach')).id].sort())
    expect(bought.find((p) => p.ingredientId === eggs)).toMatchObject({ qty: 12, unit: 'piece', purchasedOn: TODAY })
    expect((await db.shopRuns.toArray())[0].status).toBe('done')
    // back to the tiers; the oats you didn't get are still low
    expect(within(tier('Zero-prep essentials')).getByText('1 item')).toBeTruthy()
  })

  it('keeps the list the same while you shop, even when the kitchen changes', async () => {
    await keep('Eggs', 12, 'piece')
    open('/shop')
    fireEvent.click(await screen.findByRole('button', { name: 'Make the zero-prep essentials list' }))
    expect(await screen.findByText('Zero-prep essentials: 0 of 1 in the basket')).toBeTruthy()
    await db.pantryItems.add({ ingredientId: (await food('Eggs')).id!, qty: 12, unit: 'piece', purchasedOn: TODAY, expiresOn: addDays(TODAY, 20), location: 'fridge' })
    await keep('Butter', 250, 'g')
    await new Promise((r) => setTimeout(r, 50))
    expect(screen.getByText('Zero-prep essentials: 0 of 1 in the basket')).toBeTruthy()
    expect(row('Eggs')).toBeTruthy()
  })

  it('can be thrown away, after asking once', async () => {
    await keep('Eggs', 12, 'piece')
    open('/shop')
    fireEvent.click(await screen.findByRole('button', { name: 'Make the zero-prep essentials list' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel list' }))
    expect(await db.shopRuns.where('status').equals('active').count()).toBe(1)
    fireEvent.click(screen.getByRole('button', { name: 'Yes, throw this list away' }))
    expect(await screen.findByText('What kind of trip is it?')).toBeTruthy()
    expect(await db.shopRuns.where('status').equals('active').count()).toBe(0)
    expect(await db.pantryItems.count()).toBe(0)
  })
})
