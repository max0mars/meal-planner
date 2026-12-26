import type { GCalEvent } from '../../worker/calendar'
import { db } from '../db'
import { CalendarError, blockToEvent, eventToBlock, isSyncable, type CalendarClient, type CalendarConfig } from './googleEvents'
import type { TimeBlock } from './types'

export * from './googleEvents'

// ---------- the cache of what Google last said ----------

export interface CalendarCache {
  events: Record<string, GCalEvent>
  syncToken?: string
  fetchedAt: number
}

export const emptyCache = (): CalendarCache => ({ events: {}, fetchedAt: 0 })

/** Folds a batch of changed events into the cache. A cancelled event is a deletion. */
export function applyChanges(cache: CalendarCache, events: GCalEvent[], nextSyncToken: string | undefined, now: number, replace = false): CalendarCache {
  const next = replace ? {} : { ...cache.events }
  for (const ev of events) {
    if (ev.status === 'cancelled') delete next[ev.id]
    else next[ev.id] = ev
  }
  return { events: next, syncToken: nextSyncToken ?? (replace ? undefined : cache.syncToken), fetchedAt: now }
}

export const cacheBlocks = (cache: CalendarCache): TimeBlock[] => Object.values(cache.events).map(eventToBlock).filter((b): b is TimeBlock => b != null)

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const memory = new Map<string, string>()
const fallback: Store = { getItem: (k) => memory.get(k) ?? null, setItem: (k, v) => void memory.set(k, v), removeItem: (k) => void memory.delete(k) }
const defaultStore = (): Store => (typeof localStorage !== 'undefined' ? localStorage : fallback)

const cacheKey = (calendarId: string) => `gcal-cache:${calendarId}`
export function loadCache(calendarId: string, store: Store = defaultStore()): CalendarCache {
  try {
    return (JSON.parse(store.getItem(cacheKey(calendarId)) ?? 'null') as CalendarCache | null) ?? emptyCache()
  } catch {
    return emptyCache()
  }
}
export const saveCache = (calendarId: string, cache: CalendarCache, store: Store = defaultStore()) => store.setItem(cacheKey(calendarId), JSON.stringify(cache))
export const clearCache = (calendarId: string, store: Store = defaultStore()) => store.removeItem(cacheKey(calendarId))

const DAY = 86_400_000
export const WINDOW_BEFORE = 7 * DAY
export const WINDOW_AFTER = 60 * DAY

export interface RefreshResult {
  cache: CalendarCache
  /** True when Google could not be reached, so what is shown is the last copy. */
  stale: boolean
}

/**
 * Brings the cache up to date. With a sync token only what changed is fetched; if Google says the token is too old, or there
 * is none, the visible range is fetched whole. If the network fails the last copy is kept and marked stale.
 */
export async function refreshCache(client: CalendarClient, config: CalendarConfig, now: number, store: Store = defaultStore()): Promise<RefreshResult> {
  const cache = loadCache(config.calendarId, store)
  const full = async () => {
    const r = await client.list({ from: now - WINDOW_BEFORE, to: now + WINDOW_AFTER })
    return applyChanges(cache, r.events, r.nextSyncToken, now, true)
  }
  try {
    let next: CalendarCache
    if (cache.syncToken) {
      try {
        const r = await client.list({ syncToken: cache.syncToken })
        next = applyChanges(cache, r.events, r.nextSyncToken, now)
      } catch (e) {
        if (e instanceof CalendarError && e.status === 410) next = await full()
        else throw e
      }
    } else next = await full()
    saveCache(config.calendarId, next, store)
    return { cache: next, stale: false }
  } catch {
    return { cache, stale: true }
  }
}

// ---------- keeping your blocks and Google in step ----------

type Op = { op: 'upsert'; blockId: string } | { op: 'delete'; externalId: string }
const outboxKey = 'gcal-outbox'
export const loadOutbox = (store: Store = defaultStore()): Op[] => {
  try {
    return JSON.parse(store.getItem(outboxKey) ?? '[]') as Op[]
  } catch {
    return []
  }
}
const saveOutbox = (ops: Op[], store: Store) => store.setItem(outboxKey, JSON.stringify(ops))

/** Remembers a change to send to Google. The latest change for a block replaces earlier ones. */
export function queueOp(op: Op, store: Store = defaultStore()) {
  const rest = loadOutbox(store).filter((o) => !(op.op === 'upsert' ? o.op === 'upsert' && o.blockId === op.blockId : o.op === 'delete' && o.externalId === op.externalId))
  saveOutbox([...rest, op], store)
}

/**
 * Sends the queued changes to Google, in order. A change that cannot be sent (no connection) stays queued for the next
 * try. A new block gets its Google event, and the event's id is saved on the block; a changed block patches that event; a
 * skipped or deleted block removes it.
 */
export async function flushOutbox(client: CalendarClient, store: Store = defaultStore()): Promise<void> {
  const keep: Op[] = []
  for (const op of loadOutbox(store)) {
    try {
      if (op.op === 'delete') {
        await client.remove(op.externalId)
        continue
      }
      const block = await db.blocks.get(op.blockId)
      if (!block || !isSyncable(block)) continue
      if (block.skipped) {
        if (block.externalId) {
          await client.remove(block.externalId)
          await db.blocks.update(block.id, { externalId: undefined })
        }
        continue
      }
      const event = blockToEvent(block)
      if (block.externalId) {
        try {
          await client.patch(block.externalId, { summary: event.summary, start: event.start, end: event.end })
          continue
        } catch (e) {
          // the event was removed in Google meanwhile: make it again rather than lose the block's place
          if (!(e instanceof CalendarError && (e.status === 404 || e.status === 410))) throw e
        }
      }
      const id = await client.create(event)
      await db.blocks.update(block.id, { externalId: id })
    } catch (e) {
      if (e instanceof CalendarError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 0) continue // will not succeed by waiting
      keep.push(op)
    }
  }
  saveOutbox(keep, store)
}

/**
 * Applies what Google says to blocks you sent there: an event deleted in Google removes the block, and one you moved or
 * renamed there changes the block. Google wins for these, since it is where the change was made last.
 */
export async function reconcileLinked(cache: CalendarCache): Promise<void> {
  const linked = (await db.blocks.toArray()).filter((b) => b.externalId && isSyncable(b))
  for (const b of linked) {
    const ev = cache.events[b.externalId!]
    if (!ev) {
      // only treat a missing event as deleted when it should be inside what the cache covers
      // and only when this copy of Google is newer than the block, so a block just sent there is not mistaken for a deleted one
      const inRange = b.start >= cache.fetchedAt - WINDOW_BEFORE && b.start <= cache.fetchedAt + WINDOW_AFTER
      if (cache.fetchedAt > (b.updatedAt ?? 0) && inRange) await db.blocks.delete(b.id)
      continue
    }
    const g = eventToBlock(ev)
    if (!g || g.allDay) continue
    const updated = Date.parse(ev.updated ?? '')
    if (Number.isNaN(updated) || updated <= (b.updatedAt ?? 0)) continue
    if (g.start !== b.start || g.durationMin !== b.durationMin || g.title !== b.title) await db.blocks.update(b.id, { start: g.start, durationMin: g.durationMin, title: g.title })
  }
}
