import type { GCalEvent } from '../../worker/calendar'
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

/** Calendar blocks beside your own, without showing an event twice: one you made and sent to Google is shown as yours. */
export function mergeCalendar(local: TimeBlock[], google: TimeBlock[]): TimeBlock[] {
  const linked = new Set(local.map((b) => b.externalId).filter((x): x is string => !!x))
  return [...local, ...google.filter((g) => !linked.has(g.externalId!))]
}
