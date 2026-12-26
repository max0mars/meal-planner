import type { GCalEvent } from '../../worker/calendar'
import { db } from '../db'
import { daysBetween } from '../lib/expiry'
import { atTime } from './blocks'
import type { TimeBlock } from './types'

export type { GCalEvent }

export interface CalendarConfig {
  workerUrl: string
  secret: string
  calendarId: string
}

export class CalendarError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

type FetchFn = typeof fetch

/** Talks to the worker (worker/calendar.ts). It never sees a Google token. */
export class CalendarClient {
  private config: CalendarConfig
  private fetchFn: FetchFn
  constructor(config: CalendarConfig, fetchFn: FetchFn = (i, init) => fetch(i, init)) {
    this.config = config
    this.fetchFn = fetchFn
  }

  private async call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const base = this.config.workerUrl.replace(/\/+$/, '')
    const sep = path.includes('?') ? '&' : '?'
    let res: Response
    try {
      res = await this.fetchFn(`${base}${path}${sep}calendarId=${encodeURIComponent(this.config.calendarId)}`, {
        ...init,
        headers: { authorization: `Bearer ${this.config.secret}`, 'content-type': 'application/json', ...(init.headers as Record<string, string>) },
      })
    } catch {
      throw new CalendarError(0, 'offline')
    }
    if (!res.ok) throw new CalendarError(res.status, ((await res.json().catch(() => ({}))) as { error?: string }).error ?? 'error')
    return (await res.json()) as T
  }

  calendars = () => this.call<{ calendars: { id: string; name: string; primary: boolean }[] }>('/calendars').then((r) => r.calendars)
  list = (opts: { from?: number; to?: number; syncToken?: string }) => {
    const q = new URLSearchParams()
    if (opts.syncToken) q.set('syncToken', opts.syncToken)
    else {
      if (opts.from != null) q.set('from', new Date(opts.from).toISOString())
      if (opts.to != null) q.set('to', new Date(opts.to).toISOString())
    }
    return this.call<{ events: GCalEvent[]; nextSyncToken?: string }>(`/events?${q}`)
  }
  create = (event: GCalEvent) => this.call<{ id: string }>('/events', { method: 'POST', body: JSON.stringify({ event }) }).then((r) => r.id)
  patch = (id: string, event: Partial<GCalEvent>) => this.call<{ id: string }>(`/events/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify({ event }) })
  remove = (id: string) => this.call<{ ok: true }>(`/events/${encodeURIComponent(id)}`, { method: 'DELETE' })
}

// ---------- events as blocks ----------

/**
 * A Google event as a timeline block. Timed events keep their real moment (the offset in the time says which). All-day events
 * span local midnights and are flagged, so they show for the day without being "now". Cancelled events and ones with no
 * start give nothing. Recurring events arrive already expanded into single occurrences.
 */
export function eventToBlock(ev: GCalEvent): TimeBlock | null {
  if (ev.status === 'cancelled' || !ev.start || !ev.end) return null
  const base = { id: `gcal:${ev.id}`, title: ev.summary?.trim() || '(No title)', kind: 'event' as const, source: 'google' as const, externalId: ev.id }
  if (ev.start.date) {
    const endDate = ev.end.date ?? ev.start.date
    const days = Math.max(1, daysBetween(ev.start.date, endDate))
    return { ...base, start: atTime(ev.start.date, '00:00'), durationMin: days * 1440, allDay: true }
  }
  const start = Date.parse(ev.start.dateTime ?? '')
  const end = Date.parse(ev.end.dateTime ?? '')
  if (Number.isNaN(start) || Number.isNaN(end)) return null
  return { ...base, start, durationMin: Math.max(1, Math.round((end - start) / 60_000)) }
}

/** A local block as a Google event (a title, a start and an end), tagged with the block's id so it can be recognised. */
export function blockToEvent(b: TimeBlock, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): GCalEvent {
  return {
    id: b.externalId ?? '',
    summary: b.title,
    start: { dateTime: new Date(b.start).toISOString(), timeZone },
    end: { dateTime: new Date(b.start + b.durationMin * 60_000).toISOString(), timeZone },
    plannerBlockId: b.id,
  }
}

/** Only blocks you made that are an event or a task go to Google. Routines, meals, free time, calendar events and tasks whose time was worked out for you do not. */
export const isSyncable = (b: TimeBlock) => b.source === 'local' && (b.kind === 'event' || b.kind === 'task') && !b.routineId && !b.auto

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

/** Calendar blocks beside your own, without showing an event twice: one you made and sent to Google is shown as yours. */
export function mergeCalendar(local: TimeBlock[], google: TimeBlock[]): TimeBlock[] {
  const linked = new Set(local.map((b) => b.externalId).filter((x): x is string => !!x))
  return [...local, ...google.filter((g) => !linked.has(g.externalId!))]
}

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
