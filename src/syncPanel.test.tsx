// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { afterEach, expect, it } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import App from './App'
import { db } from './db'
import { seedIfEmpty } from './lib/seed'

afterEach(cleanup)

it('Settings says sync is not set up when the app has no cloud address, and offers nothing to sign in to', async () => {
  await seedIfEmpty()
  await db.settings.update('settings', { onboarded: true })
  render(
    <MemoryRouter initialEntries={['/settings']}>
      <App />
    </MemoryRouter>,
  )
  expect(await screen.findByRole('heading', { name: 'Sync between devices' })).toBeTruthy()
  expect(screen.getByText('Sync is not set up for this copy of the app.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Sign in to sync' })).toBeNull()
  expect(db.cloud === undefined || typeof db.cloud === 'object').toBe(true)
})
