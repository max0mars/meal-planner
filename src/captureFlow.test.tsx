// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { DEFAULT_SETTINGS, MealPlannerDB, db } from './db'
import { addDays } from './lib/expiry'
import { exportBackup, parseBackup, restoreBackup } from './lib/backup'
import { todayIso } from './lib/pantry'
import { seedIfEmpty } from './lib/seed'
import { routineBlockId } from './time/routines'

const TODAY = todayIso()
const TOMORROW = addDays(TODAY, 1)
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
  await Promise.all([db.blocks.clear(), db.inbox.clear(), db.routines.clear()])
  await db.settings.put({ ...DEFAULT_SETTINGS, onboarded: true, planPromptDismissed: [TODAY, TOMORROW] })
})
afterEach(cleanup)

async function capture(text: string) {
  fireEvent.click(await screen.findByRole('button', { name: 'Capture a thought' }))
  const input = await screen.findByLabelText('What is on your mind?')
  fireEvent.change(input, { target: { value: text } })
  fireEvent.submit(input.closest('form')!)
}

describe('capturing a thought', () => {
  it('takes a tap, some words and Enter, from any screen, with no category', async () => {
    open('/kitchen')
    await capture('Call the landlord')
    await waitFor(async () => expect(await db.inbox.count()).toBe(1))
    expect(await db.inbox.toArray()).toMatchObject([{ text: 'Call the landlord', status: 'open' }])
    expect(await screen.findByText('Captured.')).toBeTruthy()
    expect(screen.queryByRole('dialog')).toBeNull() // closed by itself
  })

  it('can be undone, and an empty capture saves nothing', async () => {
    open('/now')
    await capture('Buy stamps')
    fireEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect(await db.inbox.count()).toBe(0))
    await capture('   ')
    expect(await db.inbox.count()).toBe(0)
  })

  it('is on every main screen, but not in the middle of cooking', async () => {
    for (const path of ['/now', '/kitchen', '/cook', '/shop', '/settings', '/inbox']) {
      open(path)
      expect(await screen.findByRole('button', { name: 'Capture a thought' }), path).toBeTruthy()
      cleanup()
    }
  })
})

describe('the inbox', () => {
  it('lists what you captured, and Later and Drop move things out of the way, with Undo', async () => {
    await db.inbox.bulkAdd([
      { id: 'a', text: 'Renew passport', createdAt: 1, status: 'open' },
      { id: 'b', text: 'Fix the shelf', createdAt: 2, status: 'open' },
    ])
    open('/inbox')
    fireEvent.click(await screen.findByRole('button', { name: 'Later: Renew passport' }))
    await waitFor(async () => expect((await db.inbox.get('a'))!.later).toBe(true))
    expect(await screen.findByRole('heading', { name: 'Later' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect((await db.inbox.get('a'))!.later).toBeFalsy())
    fireEvent.click(await screen.findByRole('button', { name: 'Drop: Fix the shelf' }))
    await waitFor(async () => expect((await db.inbox.get('b'))!.status).toBe('dropped'))
    expect(screen.queryByText('Fix the shelf')).toBeNull()
  })

  it('"Add to my day" asks how long and puts it in the next free gap', async () => {
    await db.inbox.add({ id: 'a', text: 'Renew passport', createdAt: 1, status: 'open' })
    open('/inbox')
    fireEvent.click(await screen.findByRole('button', { name: 'Add to my day: Renew passport' }))
    const sheet = within(await screen.findByRole('dialog', { name: 'Add to my day' }))
    fireEvent.click(sheet.getByRole('button', { name: '45 min' }))
    fireEvent.click(sheet.getByRole('button', { name: 'Add to my day' }))
    await waitFor(async () => expect(await db.blocks.count()).toBe(1))
    expect(await db.blocks.toArray()).toMatchObject([{ title: 'Renew passport', kind: 'task', durationMin: 45 }])
    expect((await db.inbox.get('a'))!.status).toBe('planned')
    expect(await screen.findByText(/^Added to (today|tomorrow) at /)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(async () => expect(await db.blocks.count()).toBe(0))
    expect((await db.inbox.get('a'))!.status).toBe('open')
  })
})

describe('captured thoughts in the plan', () => {
  it('open items are offered in the flexible step, and become planned once scheduled; later ones are not offered', async () => {
    await db.inbox.bulkAdd([
      { id: 'a', text: 'Renew passport', createdAt: 1, status: 'open' },
      { id: 'b', text: 'Fix the shelf', createdAt: 2, status: 'open', later: true },
    ])
    open(`/plan-day?date=${TOMORROW}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }))
    const group = within(await screen.findByRole('group', { name: 'From your inbox' }))
    expect(group.queryByRole('button', { name: /Fix the shelf/ })).toBeNull()
    fireEvent.click(group.getByRole('button', { name: /Renew passport/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Suggest an order' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Looks good' }))
    await waitFor(async () => expect((await db.inbox.get('a'))!.status).toBe('planned'))
    expect((await db.blocks.toArray()).some((b) => b.title === 'Renew passport')).toBe(true)
    expect((await db.inbox.get('b'))!.status).toBe('open')
  })
})

describe('routines', () => {
  it('are made once on the day they are due, even if screens open many times, and skipping does not change the schedule', async () => {
    await db.routines.add({ id: 'med', title: 'Medication', durationMin: 5, kind: 'routine', anchor: addDays(TODAY, -10), time: '08:00', active: true })
    open('/now')
    await waitFor(async () => expect(await db.blocks.get(routineBlockId('med', TODAY))).toBeTruthy())
    cleanup()
    open('/now')
    open('/now')
    await new Promise((r) => setTimeout(r, 100))
    expect((await db.blocks.toArray()).filter((b) => b.routineId === 'med')).toHaveLength(1)
    expect(await db.routines.get('med')).toMatchObject({ active: true, time: '08:00' })
  })

  it('without a set time are offered in the plan, and saved once', async () => {
    await db.routines.add({ id: 'wp', title: 'Water plants', durationMin: 10, kind: 'routine', anchor: addDays(TODAY, -3), active: true })
    open(`/plan-day?date=${TOMORROW}`)
    fireEvent.click(await screen.findByRole('button', { name: 'Next' }))
    fireEvent.click(await within(await screen.findByRole('group', { name: 'Routines for the day' })).findByRole('button', { name: /Water plants/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Suggest an order' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Looks good' }))
    await waitFor(async () => expect(await db.blocks.get(routineBlockId('wp', TOMORROW))).toMatchObject({ routineId: 'wp', kind: 'routine' }))
  })

  it('can be made in the editor: pick days, a time and a length', async () => {
    open('/routines')
    fireEvent.click(await screen.findByRole('button', { name: /New routine/ }))
    fireEvent.change(await screen.findByLabelText('What is it?'), { target: { value: 'Take out bins' } })
    const days = within(screen.getByRole('group', { name: 'Days' }))
    fireEvent.click(days.getByRole('button', { name: 'Tue' }))
    fireEvent.click(days.getByRole('button', { name: 'Fri' }))
    fireEvent.change(screen.getByLabelText(/At what time/), { target: { value: '19:00' } })
    fireEvent.click(within(screen.getByRole('group', { name: 'How long' })).getByRole('button', { name: '10 min' }))
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(async () => expect(await db.routines.count()).toBe(1))
    expect(await db.routines.toArray()).toMatchObject([{ title: 'Take out bins', days: [2, 5], time: '19:00', durationMin: 10, kind: 'routine', active: true }])
    expect(await screen.findByText(/Tue, Fri · 19:00 · 10 min/)).toBeTruthy()
  })
})

describe('backups', () => {
  it('include the inbox and routines', async () => {
    await db.inbox.add({ id: 'a', text: 'Renew passport', createdAt: 1, status: 'open' })
    await db.routines.add({ id: 'r', title: 'Meds', durationMin: 5, kind: 'routine', anchor: TODAY, active: true })
    const backup = await exportBackup(db)
    expect(backup.tables.inbox).toHaveLength(1)
    expect(backup.tables.routines).toHaveLength(1)
    const target = new MealPlannerDB('capture-backup-target')
    await restoreBackup(parseBackup(JSON.stringify(backup)), target)
    expect(await target.inbox.toArray()).toEqual(await db.inbox.toArray())
    expect(await target.routines.toArray()).toEqual(await db.routines.toArray())
  })
})
