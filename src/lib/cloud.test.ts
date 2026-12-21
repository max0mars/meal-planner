import { describe, expect, it } from 'vitest'
import { mapSyncState, type CloudState } from './cloud'

const s = (phase: CloudState['phase'], status: CloudState['status'] = 'connected'): CloudState => ({ phase, status })

describe('sync status', () => {
  it('is synced when everything is in sync', () => {
    expect(mapSyncState(s('in-sync'), true)).toBe('synced')
  })
  it('is syncing while sending or receiving', () => {
    for (const phase of ['pushing', 'pulling', 'not-in-sync', 'initial'] as const) expect(mapSyncState(s(phase, 'connecting'), true), phase).toBe('syncing')
  })
  it('is offline with no connection, or when the connection dropped: not an error', () => {
    expect(mapSyncState(s('in-sync'), false)).toBe('offline')
    expect(mapSyncState(s('offline', 'offline'), true)).toBe('offline')
    expect(mapSyncState(s('not-in-sync', 'disconnected'), true)).toBe('offline')
    expect(mapSyncState(undefined, true)).toBe('offline')
  })
  it('is an error only when sync itself failed', () => {
    expect(mapSyncState(s('error', 'error'), true)).toBe('error')
    expect(mapSyncState(s('in-sync', 'error'), true)).toBe('error')
  })
})
