import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db'
import { atTime } from './blocks'
import {
  CalendarClient, CalendarError, applyChanges, blockToEvent, cacheBlocks, emptyCache, eventToBlock, flushOutbox, isSyncable, loadCache, loadOutbox, mergeCalendar, queueOp,
  reconcileLinked, refreshCache, type CalendarConfig, type GCalEvent,
} from './googleCalendar'
import { currentBlock, nextBlock } from './blocks'
import type { TimeBlock } from './types'

const CONFIG: CalendarConfig = { workerUrl: 'https://w.test', secret: 's', calendarId: 'primary' }
const mem = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}
const timed = (id: string, start: string, end: string, over: Partial<GCalEvent> = {}): GCalEvent => ({ id, summary: id, start: { dateTime: start }, end: { dateTime: end }, ...over })

describe('Google events as blocks', () => {
  it('keeps the real moment of a timed event, whatever offset it is written in', () => {
    const a = eventToBlock(timed('a', '2026-12-21T09:00:00+01:00', '2026-12-21T10:30:00+01:00'))!
    const b = eventToBlock(timed('b', '2026-12-21T08:00:00Z', '2026-12-21T09:30:00Z'))!
    expect(a.start).toBe(b.start)
    expect(a).toMatchObject({ id: 'gcal:a', kind: 'event', source: 'google', externalId: 'a', durationMin: 90, title: 'a' })
    const ny = eventToBlock(timed('c', '2026-12-21T09:00:00-05:00', '2026-12-21T10:00:00-05:00'))!
    expect(ny.start).toBe(Date.parse('2026-12-21T14:00:00Z'))
  })

  it('an all-day event spans local days and is never "now" or "next"', () => {
    const one = eventToBlock({ id: 'h', summary: 'Holiday', start: { date: '2026-12-25' }, end: { date: '2026-12-26' } })!
    expect(one).toMatchObject({ allDay: true, start: atTime('2026-12-25', '00:00'), durationMin: 1440 })
    const three = eventToBlock({ id: 'h3', summary: 'Trip', start: { date: '2026-12-24' }, end: { date: '2026-12-27' } })!
    expect(three.durationMin).toBe(3 * 1440)
    const noon = atTime('2026-12-25', '12:00')
    expect(currentBlock([one], noon)).toBeUndefined()
    expect(nextBlock([one], atTime('2026-12-24', '12:00'))).toBeUndefined()
  })

  it('leaves out cancelled events and events with no times', () => {
    expect(eventToBlock({ id: 'x', status: 'cancelled', start: { dateTime: '2026-12-21T09:00:00Z' }, end: { dateTime: '2026-12-21T10:00:00Z' } })).toBeNull()
    expect(eventToBlock({ id: 'y', summary: 'No times' })).toBeNull()
    expect(eventToBlock({ id: 'z', start: { dateTime: 'nonsense' }, end: { dateTime: 'nonsense' } })).toBeNull()
  })

  it('shows each occurrence of a recurring event as its own block, and names an untitled one', () => {
    const a = eventToBlock(timed('r_20261221', '2026-12-21T09:00:00Z', '2026-12-21T09:15:00Z', { recurringEventId: 'r' }))!
    const b = eventToBlock(timed('r_20261222', '2026-12-22T09:00:00Z', '2026-12-22T09:15:00Z', { recurringEventId: 'r' }))!
    expect(a.id).not.toBe(b.id)
    expect(eventToBlock({ id: 'n', start: { dateTime: '2026-12-21T09:00:00Z' }, end: { dateTime: '2026-12-21T09:15:00Z' } })!.title).toBe('(No title)')
  })

  it('never makes a zero-length block', () => {
    expect(eventToBlock(timed('z', '2026-12-21T09:00:00Z', '2026-12-21T09:00:00Z'))!.durationMin).toBe(1)
  })
})

describe('the copy of Google', () => {
  it('adds, replaces and removes by id', () => {
    const c1 = applyChanges(emptyCache(), [timed('a', '2026-12-21T09:00:00Z', '2026-12-21T10:00:00Z'), timed('b', '2026-12-21T11:00:00Z', '2026-12-21T12:00:00Z')], 't1', 100)
    expect(Object.keys(c1.events)).toEqual(['a', 'b'])
    const c2 = applyChanges(c1, [{ id: 'a', status: 'cancelled' }, timed('b', '2026-12-21T13:00:00Z', '2026-12-21T14:00:00Z', { summary: 'Moved' })], 't2', 200)
    expect(Object.keys(c2.events)).toEqual(['b'])
    expect(c2.events.b.summary).toBe('Moved')
    expect(c2.syncToken).toBe('t2')
    expect(applyChanges(c2, [], undefined, 300).syncToken).toBe('t2')
    expect(Object.keys(applyChanges(c2, [timed('n', '2026-12-21T09:00:00Z', '2026-12-21T10:00:00Z')], 't3', 400, true).events)).toEqual(['n'])
  })

  it('shows an event you sent to Google once, as yours', () => {
    const mine: TimeBlock = { id: 'm', title: 'Dentist', kind: 'event', start: 1, durationMin: 60, source: 'local', externalId: 'g1' }
    const same = eventToBlock(timed('g1', '2026-12-21T09:00:00Z', '2026-12-21T10:00:00Z'))!
    const other = eventToBlock(timed('g2', '2026-12-21T11:00:00Z', '2026-12-21T12:00:00Z'))!
    expect(mergeCalendar([mine], [same, other]).map((b) => b.id)).toEqual(['m', 'gcal:g2'])
  })
})

describe('refreshing', () => {
  const fake = (handler: (opts: { syncToken?: string }) => Promise<{ events: GCalEvent[]; nextSyncToken?: string }>) => ({ list: handler }) as unknown as CalendarClient
  const NOW = Date.parse('2026-12-21T12:00:00Z')

  it('fetches the visible range the first time, then only the changes', async () => {
    const store = mem()
    const seen: unknown[] = []
    const client = fake(async (o) => {
      seen.push(o)
      return o.syncToken ? { events: [{ id: 'a', status: 'cancelled' }], nextSyncToken: 't2' } : { events: [timed('a', '2026-12-21T13:00:00Z', '2026-12-21T14:00:00Z'), timed('b', '2026-12-22T13:00:00Z', '2026-12-22T14:00:00Z')], nextSyncToken: 't1' }
    })
    const first = await refreshCache(client, CONFIG, NOW, store)
    expect(first.stale).toBe(false)
    expect(Object.keys(first.cache.events)).toEqual(['a', 'b'])
    expect(seen[0]).toMatchObject({ from: expect.any(Number), to: expect.any(Number) })
    const second = await refreshCache(client, CONFIG, NOW + 1000, store)
    expect(seen[1]).toEqual({ syncToken: 't1' })
    expect(Object.keys(second.cache.events)).toEqual(['b'])
    expect(loadCache('primary', store).syncToken).toBe('t2')
  })

  it('starts again with a full fetch when the sync token has expired', async () => {
    const store = mem()
    store.setItem('gcal-cache:primary', JSON.stringify({ events: { old: timed('old', '2026-12-21T13:00:00Z', '2026-12-21T14:00:00Z') }, syncToken: 'stale', fetchedAt: 1 }))
    const client = fake(async (o) => {
      if (o.syncToken) throw new CalendarError(410, 'sync-token-expired')
      return { events: [timed('fresh', '2026-12-21T15:00:00Z', '2026-12-21T16:00:00Z')], nextSyncToken: 'new' }
    })
    const r = await refreshCache(client, CONFIG, NOW, store)
    expect(Object.keys(r.cache.events)).toEqual(['fresh']) // the old copy is replaced, not added to
    expect(r.cache.syncToken).toBe('new')
  })

  it('with no connection, keeps the last copy and says it may be stale', async () => {
    const store = mem()
    store.setItem('gcal-cache:primary', JSON.stringify({ events: { a: timed('a', '2026-12-21T13:00:00Z', '2026-12-21T14:00:00Z') }, syncToken: 't', fetchedAt: 5 }))
    const r = await refreshCache(fake(async () => Promise.reject(new CalendarError(0, 'offline'))), CONFIG, NOW, store)
    expect(r.stale).toBe(true)
    expect(cacheBlocks(r.cache).map((b) => b.title)).toEqual(['a'])
  })
})

describe('the client', () => {
  it('sends the secret and the calendar, and turns a refusal into an error with its status', async () => {
    const calls: { url: string; headers: Record<string, string> }[] = []
    const ok = new CalendarClient(CONFIG, (async (url: string, init: RequestInit) => {
      calls.push({ url, headers: init.headers as Record<string, string> })
      return Response.json({ events: [] })
    }) as unknown as typeof fetch)
    await ok.list({ from: 0, to: 1000 })
    expect(calls[0].url).toMatch(/^https:\/\/w\.test\/events\?from=.*&to=.*&calendarId=primary$/)
    expect(calls[0].headers.authorization).toBe('Bearer s')
    const no = new CalendarClient(CONFIG, (async () => Response.json({ error: 'unauthorised' }, { status: 401 })) as unknown as typeof fetch)
    await expect(no.calendars()).rejects.toMatchObject({ status: 401, message: 'unauthorised' })
    const down = new CalendarClient(CONFIG, (async () => Promise.reject(new TypeError('Failed to fetch'))) as unknown as typeof fetch)
    await expect(down.calendars()).rejects.toMatchObject({ status: 0 })
  })
})

describe('sending your blocks to Google', () => {
  beforeEach(() => db.blocks.clear())
  const block = (over: Partial<TimeBlock> = {}): TimeBlock => ({ id: 'b1', title: 'Dentist', kind: 'event', start: Date.parse('2026-12-21T10:00:00Z'), durationMin: 60, source: 'local', ...over })
  const recorder = () => {
    const log: string[] = []
    const client = {
      create: async (e: GCalEvent) => (log.push(`create ${e.summary} ${e.plannerBlockId}`), 'g1'),
      patch: async (id: string, e: Partial<GCalEvent>) => (log.push(`patch ${id} ${e.summary}`), { id }),
      remove: async (id: string) => (log.push(`remove ${id}`), { ok: true as const }),
    }
    return { log, client: client as unknown as CalendarClient }
  }

  it('only events and tasks you made go', () => {
    expect(isSyncable(block())).toBe(true)
    expect(isSyncable(block({ kind: 'task' }))).toBe(true)
    for (const over of [{ kind: 'routine' as const }, { kind: 'meal' as const }, { kind: 'free' as const }, { source: 'google' as const }, { routineId: 'r' }]) expect(isSyncable(block(over))).toBe(false)
  })

  it('writes the block as an event with its times and its id', () => {
    const e = blockToEvent(block(), 'Europe/London')
    expect(e).toMatchObject({ summary: 'Dentist', plannerBlockId: 'b1', start: { dateTime: '2026-12-21T10:00:00.000Z', timeZone: 'Europe/London' }, end: { dateTime: '2026-12-21T11:00:00.000Z' } })
  })

  it('creates the Google event for a new block and saves its id on the block', async () => {
    const store = mem()
    await db.blocks.add(block())
    queueOp({ op: 'upsert', blockId: 'b1' }, store)
    const { log, client } = recorder()
    await flushOutbox(client, store)
    expect(log).toEqual(['create Dentist b1'])
    expect((await db.blocks.get('b1'))!.externalId).toBe('g1')
    expect(loadOutbox(store)).toEqual([])
  })

  it('patches the same event on a later edit, and removes it when the block is skipped or deleted', async () => {
    const store = mem()
    await db.blocks.add(block({ externalId: 'g1', title: 'Dentist (moved)' }))
    queueOp({ op: 'upsert', blockId: 'b1' }, store)
    const { log, client } = recorder()
    await flushOutbox(client, store)
    expect(log).toEqual(['patch g1 Dentist (moved)'])
    await db.blocks.update('b1', { skipped: true })
    queueOp({ op: 'upsert', blockId: 'b1' }, store)
    await flushOutbox(client, store)
    expect(log.at(-1)).toBe('remove g1')
    expect((await db.blocks.get('b1'))!.externalId).toBeUndefined()
    queueOp({ op: 'delete', externalId: 'g9' }, store)
    await flushOutbox(client, store)
    expect(log.at(-1)).toBe('remove g9')
  })

  it('makes the event again if it was deleted in Google meanwhile', async () => {
    const store = mem()
    await db.blocks.add(block({ externalId: 'gone' }))
    queueOp({ op: 'upsert', blockId: 'b1' }, store)
    const log: string[] = []
    const client = {
      patch: async () => Promise.reject(new CalendarError(404, 'not-found')),
      create: async () => (log.push('create'), 'g2'),
    } as unknown as CalendarClient
    await flushOutbox(client, store)
    expect(log).toEqual(['create'])
    expect((await db.blocks.get('b1'))!.externalId).toBe('g2')
  })

  it('keeps changes queued while offline and sends them when it can, once and in order', async () => {
    const store = mem()
    await db.blocks.add(block())
    queueOp({ op: 'upsert', blockId: 'b1' }, store)
    queueOp({ op: 'upsert', blockId: 'b1' }, store) // the same block twice is one change
    expect(loadOutbox(store)).toHaveLength(1)
    const offline = { create: async () => Promise.reject(new CalendarError(0, 'offline')) } as unknown as CalendarClient
    await flushOutbox(offline, store)
    expect(loadOutbox(store)).toHaveLength(1)
    const { log, client } = recorder()
    await flushOutbox(client, store)
    expect(log).toEqual(['create Dentist b1'])
    expect(loadOutbox(store)).toEqual([])
  })
})

describe('Google changes your linked blocks', () => {
  beforeEach(() => db.blocks.clear())
  const NOW = Date.parse('2026-12-21T12:00:00Z')
  const local = (over: Partial<TimeBlock> = {}): TimeBlock => ({ id: 'b1', title: 'Dentist', kind: 'event', start: Date.parse('2026-12-21T15:00:00Z'), durationMin: 60, source: 'local', externalId: 'g1', ...over })

  it('moves and renames a block when the event was changed in Google since', async () => {
    await db.blocks.add(local())
    const updated = new Date(Date.now() + 1000).toISOString()
    const cache = applyChanges(emptyCache(), [timed('g1', '2026-12-21T16:00:00Z', '2026-12-21T17:30:00Z', { summary: 'Dentist (new time)', updated })], 't', NOW)
    await reconcileLinked(cache)
    expect(await db.blocks.get('b1')).toMatchObject({ start: Date.parse('2026-12-21T16:00:00Z'), durationMin: 90, title: 'Dentist (new time)' })
  })

  it('removes a block whose event was deleted in Google, but not one just sent there', async () => {
    await db.blocks.add(local())
    const stale = { ...emptyCache(), fetchedAt: 1 } // a copy older than the block: it cannot know about the event yet
    await reconcileLinked(stale)
    expect(await db.blocks.get('b1')).toBeTruthy()
    await reconcileLinked({ ...emptyCache(), fetchedAt: Date.now() + 5000 })
    expect(await db.blocks.get('b1')).toBeUndefined()
  })

  it('leaves blocks that were never sent, and events from far outside what it fetched', async () => {
    await db.blocks.bulkAdd([local({ id: 'plain', externalId: undefined }), local({ id: 'far', start: Date.parse('2030-01-01T10:00:00Z'), externalId: 'g9' })])
    await reconcileLinked({ ...emptyCache(), fetchedAt: Date.now() + 5000 })
    expect(await db.blocks.get('plain')).toBeTruthy()
    expect(await db.blocks.get('far')).toBeTruthy()
  })
})
