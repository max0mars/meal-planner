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
const recipe = async (seedId: string) => (await db.recipes.filter((r) => r.seedId === seedId).first())!
async function stock(name: string, qty: number, unit: Unit = 'g') {
  const f = (await db.ingredients.where('name').equals(name).first())!
  return (await db.pantryItems.add({ ingredientId: f.id!, qty, unit, purchasedOn: TODAY, expiresOn: addDays(TODAY, 20), location: 'fridge' })) as string
}

describe('the Cook tab', () => {
  it('lists bases with how much effort they are and how they can be eaten after, then plates', async () => {
    open('/cook')
    expect(await screen.findByRole('heading', { name: 'Cook' })).toBeTruthy()
    const chili = (await screen.findByRole('link', { name: 'Big-pot chili' })).closest('li')!
    expect(within(chili).getByText('Some effort')).toBeTruthy()
    expect(within(chili).getByText('Keeps 4 days')).toBeTruthy()
    expect(within(chili).getByText(/Then: .*Chili mac/)).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'No-cook plates' })).toBeTruthy()
    // the whole library is one tap away, not in the way
    expect(screen.getByRole('link', { name: 'All recipes' }).getAttribute('href')).toBe('/recipes')
    expect(screen.queryByText('Lasagne')).toBeNull()
  })

  it('suggests the bases you have most of when you start a batch', async () => {
    for (const [name, qty, unit] of [['Lentils', 500, 'g'], ['Coconut milk (canned)', 400, 'ml'], ['Canned tomatoes', 400, 'g'], ['Vegetable broth', 1000, 'ml']] as const) {
      await stock(name, qty, unit)
    }
    open('/cook')
    fireEvent.click(await screen.findByRole('link', { name: 'Plan a batch cook' }))
    expect(await screen.findByRole('heading', { name: 'What will you cook?' })).toBeTruthy()
    const first = screen.getAllByRole('button').find((b) => b.className === 'choice-card')!
    expect(first.textContent).toContain('Easy lentil dal')
    expect(first.textContent).toContain('You have 4 of 4 things')
  })
})

describe('setting up a batch and coasting on it', () => {
  it('plans the size, the remixes and when, then makes its shopping list', async () => {
    open('/cook')
    fireEvent.click(await screen.findByRole('link', { name: 'Batch cook Big-pot chili' }))
    expect(await screen.findByRole('heading', { name: 'Big-pot chili' })).toBeTruthy()
    // three days at two portions a day
    expect(screen.getByRole('status').textContent).toBe('Makes 6 portions')
    expect(screen.getByRole('button', { name: '3 days' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: '4 days' }))
    expect(screen.getByRole('status').textContent).toBe('Makes 8 portions')

    // day 1 is the base, the days after are remixes, quickest first; a day can be swapped
    const plan = [...document.querySelectorAll('.remix-plan li')].map((li) => li.textContent)
    expect(plan).toEqual(['Day 1 Big-pot chili, as it is', 'Day 2 Chili nachos', 'Day 3 Chili baked potato', 'Day 4 Chili mac'])
    fireEvent.click(screen.getByRole('button', { name: 'Swap day 2' }))
    expect(document.querySelectorAll('.remix-plan li')[1].textContent).not.toBe('Day 2 Chili nachos')

    // "whenever" is the default, so it can never be late
    expect(screen.getByRole('button', { name: 'Whenever' }).getAttribute('aria-pressed')).toBe('true')
    expect(screen.getByRole('heading', { name: /things to buy/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Make a shopping list' }))

    expect(await screen.findByRole('heading', { name: 'Shop' })).toBeTruthy()
    const [batch] = await db.batches.toArray()
    expect(batch).toMatchObject({ portions: 8, coastDays: 4, status: 'planned', plannedFor: undefined })
    expect(batch.remixPlan).toHaveLength(3)
    const [run] = await db.shopRuns.toArray()
    expect(run).toMatchObject({ tier: 'batch', status: 'active', batchId: batch.id })
    const mince = (await db.ingredients.where('name').equals('Ground beef (80/20)').first())!
    expect(run.items.find((i) => i.ingredientId === mince.id)).toMatchObject({ grams: 667, useFirst: true, reasons: ['For Big-pot chili'] })
    expect(await screen.findByText(/Batch cook run: 0 of \d+ in the basket/)).toBeTruthy()
  })

  it('freezes what will not be eaten while it keeps', async () => {
    const rice = await recipe('base:rice-pot')
    open(`/cook/batch?recipe=${rice.id}`)
    fireEvent.click(await screen.findByRole('button', { name: '4 days' }))
    expect(screen.getByRole('status').textContent).toBe('Makes 8 portions: 2 go in the freezer')
  })

  it('makes less when you already have portions ready', async () => {
    const chili = await recipe('base:big-pot-chili')
    await db.leftovers.add({ recipeId: chili.id, name: 'Big-pot chili', servingsLeft: 2, cookedOn: TODAY, expiresOn: addDays(TODAY, 3), location: 'fridge' })
    open(`/cook/batch?recipe=${chili.id}`)
    expect((await screen.findByRole('status')).textContent).toBe('Makes 4 portions')
    expect(screen.getByText(/You already have 2 portions ready/)).toBeTruthy()
  })

  it('shopping, then cooking: the batch goes in the fridge as portions, and Food offers them', async () => {
    const dal = await recipe('base:lentil-dal')
    open(`/cook/batch?recipe=${dal.id}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Today' }))
    fireEvent.click(screen.getByRole('button', { name: 'Make a shopping list' }))
    await screen.findByText(/in the basket/)
    // tick everything, then done
    for (const row of document.querySelectorAll<HTMLButtonElement>('.run-row')) fireEvent.click(row)
    await waitFor(() => expect(screen.getByText(/(\d+) of \1 in the basket/)).toBeTruthy())
    fireEvent.click(screen.getByRole('button', { name: 'Done shopping' }))
    expect(await screen.findByText(/Put \d+ things in your kitchen/)).toBeTruthy()
    expect(await db.pantryItems.count()).toBeGreaterThan(2)

    cleanup()
    open('/cook')
    const card = await screen.findByRole('group', { name: 'Planned: Easy lentil dal' })
    expect(within(card).getByText('You have everything')).toBeTruthy()
    expect(within(card).getByText('Today')).toBeTruthy()
    fireEvent.click(within(card).getByRole('link', { name: 'Cook now' }))

    // cook mode: what to get out, one step at a time, then how many it made
    expect(await screen.findByRole('heading', { name: 'Get these out' })).toBeTruthy()
    expect(screen.getByText(/Amounts are for 6 portions/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Start' }))
    expect(screen.getByRole('heading', { name: 'Step 1' })).toBeTruthy()
    while (screen.queryByRole('button', { name: 'Next' })) fireEvent.click(screen.getByRole('button', { name: 'Next' }))
    expect(screen.getByRole('heading', { name: /How many portions/ })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Fewer portions' }))
    expect(screen.getByText('Makes 5 portions')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Put it away' }))

    expect(await screen.findByRole('heading', { name: /^Today/ })).toBeTruthy()
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Main' })).getByRole('link', { name: 'Food' }))
    const [portion] = await db.leftovers.toArray()
    expect(portion).toMatchObject({ recipeId: dal.id, name: 'Easy lentil dal', servingsLeft: 5, location: 'fridge', expiresOn: addDays(TODAY, 4) })
    expect((await db.batches.toArray())[0]).toMatchObject({ status: 'cooked', cookedOn: TODAY })
    // the lentils it used are gone from the kitchen
    const lentils = (await db.ingredients.where('name').equals('Lentils').first())!
    expect(await db.pantryItems.where('ingredientId').equals(lentils.id!).count()).toBe(0)
    expect(await screen.findByRole('button', { name: 'Eat one: Easy lentil dal' })).toBeTruthy()
  })

  it('goes straight to cooking when you already have everything, remix extras included', async () => {
    const oats = await recipe('base:overnight-oats')
    await stock('Rolled oats', 1000)
    await stock('Whole milk', 2000, 'ml')
    // the remixes' extras count too
    await stock('Banana', 4, 'piece')
    await stock('Peanut butter', 300)
    await stock('Blueberries', 300)
    await stock('Apple', 4, 'piece')
    await stock('Cinnamon', 50)
    open(`/cook/batch?recipe=${oats.id}`)
    expect(await screen.findByRole('heading', { name: 'You have everything' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cook now' }))
    expect(await screen.findByRole('heading', { name: 'Get these out' })).toBeTruthy()
  })
})
