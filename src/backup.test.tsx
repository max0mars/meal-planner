// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, beforeEach } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import viteConfig from '../vite.config.ts?raw'
import mainSource from './main.tsx?raw'
import { DEFAULT_SETTINGS, MealPlannerDB, db } from './db'
import { backupFileName, BackupError, exportBackup, parseBackup, restoreBackup } from './lib/backup'
import { seedIfEmpty } from './lib/seed'
import { seedBaselineRecipes } from './lib/seedRecipes'

let n = 0
async function populated() {
  const database = new MealPlannerDB(`backup-${n++}`)
  await seedIfEmpty(database)
  await seedBaselineRecipes(database)
  const milk = (await database.ingredients.where('name').equals('Whole milk').first())!
  await database.pantryItems.add({ ingredientId: milk.id!, quantity: 1000, unit: 'ml', location: 'fridge', purchasedOn: '2026-01-01', expiresOn: '2026-01-08' } as never)
  await database.trips.add({ date: '2026-01-05', after: 'start', time: '09:00', note: 'big shop' })
  await database.tagSensitivities.put({ tag: 'gluten', level: 'major' } as never)
  return database
}

afterEach(cleanup)

describe('backup and restore', () => {
  it('a restored backup is identical to what was saved, in every table', async () => {
    const source = await populated()
    const backup = await exportBackup(source)
    const target = new MealPlannerDB(`backup-${n++}`)
    await restoreBackup(parseBackup(JSON.stringify(backup)), target)
    for (const t of ['ingredients', 'pantryItems', 'recipes', 'trips', 'tagSensitivities', 'settings']) {
      expect(await target.table(t).toArray(), t).toEqual(await source.table(t).toArray())
    }
  })

  it('carries batches, always-keep foods and shopping runs', async () => {
    const source = await populated()
    await source.batches.add({ recipeId: 1, portions: 6, coastDays: 3, status: 'planned', remixPlan: [2], createdOn: '2026-01-04' })
    await source.staples.put({ ingredientId: 3, keepQty: 12, unit: 'piece' })
    await source.shopRuns.add({ tier: 'essentials', createdOn: '2026-01-04', status: 'active', items: [{ ingredientId: 3, grams: 600, reasons: ['Keep stocked'], useFirst: false, checked: true }] })
    const target = new MealPlannerDB(`backup-${n++}`)
    await restoreBackup(parseBackup(JSON.stringify(await exportBackup(source))), target)
    for (const t of ['batches', 'staples', 'shopRuns']) expect(await target.table(t).toArray(), t).toEqual(await source.table(t).toArray())
  })

  it('restores a backup from before batches, turning its planned meals into a batch', async () => {
    const source = await populated()
    const rice = (await source.ingredients.where('name').equals('White rice').first())!
    const recipeId = (await source.recipes.add({ title: 'Rice pot', servings: 4, servingsPerMeal: 1, ingredients: [{ ingredientId: rice.id!, qty: 300, unit: 'g' }], steps: [], estMinutes: 20, actualMinutesHistory: [] })) as number
    const soon = new Date(Date.now() + 2 * 86_400_000).toLocaleDateString('en-CA')
    await source.mealPlan.add({ date: soon, slot: 'dinner', recipeId, servingsPlanned: 2, status: 'planned' })
    const old = JSON.parse(JSON.stringify(await exportBackup(source)))
    old.version = 3
    delete old.tables.batches
    delete old.tables.staples
    delete old.tables.shopRuns
    const target = new MealPlannerDB(`backup-${n++}`)
    await restoreBackup(parseBackup(JSON.stringify(old)), target)
    expect(await target.batches.toArray()).toMatchObject([{ recipeId, portions: 2, plannedFor: soon, status: 'planned' }])
    expect(await target.staples.count()).toBe(0)
  })

  it('restoring replaces what was there', async () => {
    const source = await populated()
    const backup = await exportBackup(source)
    const target = new MealPlannerDB(`backup-${n++}`)
    await seedIfEmpty(target)
    await target.trips.add({ date: '2030-01-01', after: 'start', time: '10:00' })
    await restoreBackup(backup, target)
    expect((await target.trips.toArray()).map((t) => t.date)).toEqual(['2026-01-05'])
  })

  it('rejects files that are not backups, and changes nothing', async () => {
    const target = await populated()
    const before = await target.recipes.count()
    expect(() => parseBackup('not json')).toThrow(BackupError)
    expect(() => parseBackup('{"hello":1}')).toThrow(/not a Meal Planner backup/)
    const damaged = JSON.parse(JSON.stringify(await exportBackup(target)))
    delete damaged.tables.recipes
    expect(() => parseBackup(JSON.stringify(damaged))).toThrow(/recipes/)
    expect(await target.recipes.count()).toBe(before)
  })

  it('a failed restore rolls back: nothing is half written', async () => {
    const target = await populated()
    const before = await target.recipes.count()
    const bad = await exportBackup(target)
    bad.tables.pantryItems = [{ id: 1 }, { id: 1 }] // a duplicate key makes bulkAdd fail midway
    await expect(restoreBackup(bad, target)).rejects.toBeTruthy()
    expect(await target.recipes.count()).toBe(before)
    expect(await target.trips.count()).toBe(1)
  })

  it('names the file by date', () => {
    expect(backupFileName(new Date('2026-03-04T12:00:00Z'))).toBe('meal-planner-backup-2026-03-04.json')
  })
})

describe('the Settings screen', () => {
  const open = () =>
    render(
      <MemoryRouter initialEntries={['/settings']}>
        <App />
      </MemoryRouter>,
    )
  it('saves how many portions you eat a day and how long a batch covers', async () => {
    await seedIfEmpty()
    await db.settings.put({ ...DEFAULT_SETTINGS })
    open()
    fireEvent.change(await screen.findByLabelText('Portions a day'), { target: { value: '3' } })
    fireEvent.change(screen.getByLabelText('A batch cook covers'), { target: { value: '4' } })
    await waitFor(async () => expect(await db.settings.get(1)).toMatchObject({ portionsPerDay: 3, coastDays: 4 }))
  })

  it('keeps calories and protein out of the way until you turn them on', async () => {
    await seedIfEmpty()
    await db.settings.put({ ...DEFAULT_SETTINGS })
    open()
    await screen.findByRole('heading', { name: 'Calories and protein' })
    expect(screen.queryByLabelText('Calories')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Show' }))
    fireEvent.change(await screen.findByLabelText('Calories'), { target: { value: '2200' } })
    await waitFor(async () => expect(await db.settings.get(1)).toMatchObject({ showNutrition: true, kcalTarget: 2200 }))
  })

  it('turns the "haven\'t eaten" nudge on and off', async () => {
    await seedIfEmpty()
    await db.settings.put({ ...DEFAULT_SETTINGS })
    open()
    const off = await screen.findByRole('button', { name: 'Off' })
    expect(off.getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'After 5 hours' }))
    await waitFor(async () => expect((await db.settings.get(1))!.eatNudgeHours).toBe(5))
  })

  describe('everyday meals: choosing kinds of food', () => {
    beforeEach(async () => {
      await db.recipes.clear() // earlier tests leave recipes behind, and the counts come from them
    })
    const recipe = (title: string, cuisine?: string) => ({
      title, servings: 4, servingsPerMeal: 1, ingredients: [], steps: ['Cook.'], estMinutes: 30, actualMinutesHistory: [], cuisine,
    })
    const chip = (name: string) => screen.findByRole('button', { name: new RegExp(`^${name}\\d+$`) })
    const shown = () => [...document.querySelectorAll('[aria-label="Cuisines to prefer"] button')].map((x) => x.textContent?.replace(/\d+$/, ''))

    it('offers a handful of broad regions, with how many of your recipes are in each, starting from the everyday western ones', async () => {
      await seedIfEmpty()
      await db.settings.put({ ...DEFAULT_SETTINGS })
      // Spanish and Italian are both Southern European. Turkish is Mediterranean & Middle Eastern. The last has no cuisine.
      await db.recipes.bulkAdd([recipe('Paella', 'Spanish'), recipe('Lasagne', 'Italian'), recipe('Pizza', 'Italian'), recipe('Falafel', 'Turkish'), recipe('My stew')])
      open()
      const southern = await chip('Southern European')
      expect(southern.textContent).toBe('Southern European3')
      expect(southern.getAttribute('aria-pressed')).toBe('true')
      expect((await chip('Mediterranean & Middle Eastern')).textContent).toBe('Mediterranean & Middle Eastern1')
      expect((await chip('Mediterranean & Middle Eastern')).getAttribute('aria-pressed')).toBe('false')
      expect(shown()).toHaveLength(9) // not one button per cuisine
      expect(shown()).not.toContain('Italian')
    })

    it('lets you choose several, and saves each choice', async () => {
      await seedIfEmpty()
      await db.settings.put({ ...DEFAULT_SETTINGS, preferredCuisines: [] })
      open()
      fireEvent.click(await chip('Asian'))
      fireEvent.click(await chip('African'))
      await waitFor(async () => expect((await db.settings.get(1))!.preferredCuisines).toEqual(['African', 'Asian']))
      expect((await chip('Asian')).getAttribute('aria-pressed')).toBe('true')
      expect((await chip('British & Irish')).getAttribute('aria-pressed')).toBe('false')
      fireEvent.click(await chip('Asian')) // off again
      await waitFor(async () => expect((await db.settings.get(1))!.preferredCuisines).toEqual(['African']))
    })

    it('clears them all, which treats every cuisine equally', async () => {
      await seedIfEmpty()
      await db.settings.put({ ...DEFAULT_SETTINGS })
      open()
      fireEvent.click(await screen.findByRole('button', { name: 'Clear all' }))
      await waitFor(async () => expect((await db.settings.get(1))!.preferredCuisines).toEqual([]))
      await waitFor(() => expect(screen.queryByRole('button', { name: 'Clear all' })).toBeNull())
      expect((await db.settings.get(1))!.preferFamiliar).toBe(false) // nothing to lean towards
    })

    it('brings older installs across: the on/off switch, and single cuisines saved before regions', async () => {
      const { withDefaults } = await import('./db')
      const { DEFAULT_REGIONS } = await import('./lib/cuisine')
      const { preferredCuisines: _a, ...base } = DEFAULT_SETTINGS
      void _a
      expect(withDefaults({ ...base, preferFamiliar: true }).preferredCuisines).toEqual(DEFAULT_REGIONS)
      expect(withDefaults({ ...base, preferFamiliar: false }).preferredCuisines).toEqual([])
      expect(withDefaults({ ...base, preferFamiliar: false }).preferFamiliar).toBe(false)
      // single cuisines become their regions, once each, in the usual order; unknown ones are dropped
      expect(withDefaults({ ...base, preferredCuisines: ['Thai', 'Italian', 'Spanish', 'Nowhere', 'Asian'] }).preferredCuisines).toEqual(['Southern European', 'Asian'])
      expect(withDefaults({ ...base, preferredCuisines: ['Asian'] }).preferredCuisines).toEqual(['Asian'])
    })
  })

  it('asks before replacing everything with a backup, and cancel changes nothing', async () => {
    await seedIfEmpty()
    open()
    const file = new File([JSON.stringify(await exportBackup())], 'b.json', { type: 'application/json' })
    fireEvent.change(await screen.findByLabelText('Backup file'), { target: { files: [file] } })
    expect(await screen.findByText(/replaces everything/i)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByText(/replaces everything/i)).toBeNull())
  })

  it('tells you a wrong file is not a backup', async () => {
    await seedIfEmpty()
    open()
    fireEvent.change(await screen.findByLabelText('Backup file'), { target: { files: [new File(['{}'], 'x.json')] } })
    expect(await screen.findByText(/not a Meal Planner backup/)).toBeTruthy()
  })
})

describe('ready to install', () => {
  const icons = Object.keys(import.meta.glob('../public/icons/*.png')).map((p) => p.replace('../public/', ''))

  it('every icon the manifest names exists, and the app uses relative paths so it works in a subfolder', () => {
    expect(viteConfig).toContain("base: './'")
    const named = [...viteConfig.matchAll(/src: '(icons\/[^']+)'/g)].map((m) => m[1])
    expect(named.length).toBe(3)
    for (const path of named) expect(icons, path).toContain(path)
    expect(icons).toContain('icons/apple-touch-icon.png')
    expect(mainSource).toContain('HashRouter') // deep links work on a host with no rewrite rules
  })
})
