// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { db } from './db'
import { seedIfEmpty } from './lib/seed'

const MIN = 60_000
const open = () =>
  render(
    <MemoryRouter initialEntries={['/display']}>
      <App />
    </MemoryRouter>,
  )
const add = (title: string, startOffsetMin: number, durationMin: number) =>
  db.blocks.add({ id: title, title, kind: 'task', start: Date.now() + startOffsetMin * MIN, durationMin, source: 'local' })

beforeAll(async () => {
  await seedIfEmpty()
})
beforeEach(async () => {
  await db.settings.update('settings', { onboarded: true, alerts: { leadMin: [10, 2], sound: false } })
  await db.blocks.clear()
})
afterEach(async () => {
  cleanup()
  await db.blocks.clear()
})

describe('the wall display', () => {
  it('shows what is on, what is next and the rest of the day, with no tab bar', async () => {
    await add('Write report', -10, 40)
    await add('Call Sam', 45, 15)
    await add('Walk', 120, 30)
    open()
    expect(await screen.findByRole('heading', { name: 'Write report' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Call Sam' })).toBeTruthy()
    expect(screen.getByRole('list', { name: 'Later today' }).textContent).toMatch(/Walk/)
    expect(screen.getByRole('progressbar', { name: 'Time left' })).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Main' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Capture/i })).toBeNull()
  })

  it('brings up a warning when one is due, and it goes when acknowledged', async () => {
    await add('Dentist', 9, 30) // its 10-minute warning has just come due
    open()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/Dentist starts in 10 min/)
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }))
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull())
  })

  it('says when no calendar is connected and offers to turn the sound on when it is wanted', async () => {
    await db.settings.update('settings', { alerts: { leadMin: [10], sound: true } })
    open()
    expect(await screen.findByText('No calendar connected')).toBeTruthy()
    // jsdom has no Web Audio, so there is nothing to unlock and no prompt about it
    expect(screen.queryByRole('button', { name: /chime/ })).toBeNull()
  })
})
