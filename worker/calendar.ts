/**
 * A small proxy between the app and the Google Calendar API. It holds the long-lived refresh token, so the token never
 * reaches the browser or the repository. Runs as a Cloudflare Worker (the same code works as a Netlify function with a
 * thin wrapper). Secrets are set as environment variables on the worker, see worker/README.md.
 *
 *   GET    /calendars                                  -> { calendars: [{ id, name, primary }] }
 *   GET    /events?calendarId=&from=&to=&syncToken=    -> { events, nextSyncToken }   (410 when the syncToken is too old)
 *   POST   /events?calendarId=        { event }        -> { id }
 *   PATCH  /events/:id?calendarId=    { event }        -> { id }
 *   DELETE /events/:id?calendarId=                     -> { ok: true }
 *
 * Every request needs `Authorization: Bearer <APP_SECRET>`.
 */

export interface Env {
  GOOGLE_CLIENT_ID: string
  GOOGLE_CLIENT_SECRET: string
  GOOGLE_REFRESH_TOKEN: string
  /** The secret the app sends. Set the same value in the app's Settings. */
  APP_SECRET: string
  /** The address the app is served from, for CORS. Missing means any address (the secret still protects it). */
  ALLOWED_ORIGIN?: string
}

/** What the app needs from a Google event, and nothing more (no attendees, no links, no descriptions). */
export interface GCalEvent {
  id: string
  status?: string
  summary?: string
  start?: { date?: string; dateTime?: string; timeZone?: string }
  end?: { date?: string; dateTime?: string; timeZone?: string }
  recurringEventId?: string
  updated?: string
  plannerBlockId?: string
}

type FetchFn = (input: string, init?: RequestInit) => Promise<Response>

const API = 'https://www.googleapis.com/calendar/v3'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'

type TokenCache = { token: string; expires: number; key: string } | null

async function accessToken(env: Env, fetchFn: FetchFn, now: number, store: { cached: TokenCache }): Promise<string> {
  const cached = store.cached
  const key = env.GOOGLE_REFRESH_TOKEN
  if (cached && cached.key === key && cached.expires > now + 60_000) return cached.token
  const res = await fetchFn(TOKEN_URL, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ client_id: env.GOOGLE_CLIENT_ID, client_secret: env.GOOGLE_CLIENT_SECRET, refresh_token: env.GOOGLE_REFRESH_TOKEN, grant_type: 'refresh_token' }),
  })
  if (!res.ok) throw new HttpError(502, 'google-auth-failed')
  const body = (await res.json()) as { access_token: string; expires_in: number }
  store.cached = { token: body.access_token, expires: now + body.expires_in * 1000, key }
  return body.access_token
}

class HttpError extends Error {
  status: number
  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

/** Compares in constant time, so the secret cannot be guessed from how fast a wrong one is refused. */
function same(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  return diff === 0
}

const trim = (e: Record<string, unknown>): GCalEvent => {
  const priv = (e.extendedProperties as { private?: Record<string, string> } | undefined)?.private
  return {
    id: String(e.id),
    status: e.status as string | undefined,
    summary: e.summary as string | undefined,
    start: e.start as GCalEvent['start'],
    end: e.end as GCalEvent['end'],
    recurringEventId: e.recurringEventId as string | undefined,
    updated: e.updated as string | undefined,
    plannerBlockId: priv?.plannerBlockId,
  }
}

/** A body the app is allowed to send: a title, a start and an end, and the id of the block it came from. */
function eventBody(raw: unknown, partial: boolean): Record<string, unknown> {
  const e = (raw ?? {}) as GCalEvent
  const body: Record<string, unknown> = {}
  if (typeof e.summary === 'string') body.summary = e.summary.slice(0, 1024)
  if (e.start && typeof e.start === 'object') body.start = e.start
  if (e.end && typeof e.end === 'object') body.end = e.end
  if (typeof e.plannerBlockId === 'string') body.extendedProperties = { private: { plannerBlockId: e.plannerBlockId } }
  if (!partial && (!body.summary || !body.start || !body.end)) throw new HttpError(400, 'event-needs-title-start-end')
  return body
}

export function createHandler(fetchFn: FetchFn = (i, init) => fetch(i, init), clock: () => number = Date.now) {
  // the Google token is kept for as long as it is good, so most requests need one call to Google and not two
  const store: { cached: TokenCache } = { cached: null }
  return async (request: Request, env: Env): Promise<Response> => {
    const cors = {
      'access-control-allow-origin': env.ALLOWED_ORIGIN ?? '*',
      'access-control-allow-headers': 'authorization, content-type',
      'access-control-allow-methods': 'GET, POST, PATCH, DELETE, OPTIONS',
      vary: 'origin',
    }
    const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'content-type': 'application/json' } })
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })

    try {
      const auth = request.headers.get('authorization') ?? ''
      if (!env.APP_SECRET || !same(auth, `Bearer ${env.APP_SECRET}`)) throw new HttpError(401, 'unauthorised')

      const url = new URL(request.url)
      const calendarId = encodeURIComponent(url.searchParams.get('calendarId') || 'primary')
      const google = async (path: string, init: RequestInit = {}) => {
        const token = await accessToken(env, fetchFn, clock(), store)
        return fetchFn(`${API}${path}`, { ...init, headers: { ...(init.headers as Record<string, string>), authorization: `Bearer ${token}`, 'content-type': 'application/json' } })
      }
      const fail = async (res: Response) => {
        throw new HttpError(res.status === 410 ? 410 : res.status === 404 ? 404 : 502, res.status === 410 ? 'sync-token-expired' : 'google-error')
      }

      if (request.method === 'GET' && url.pathname === '/calendars') {
        const res = await google('/users/me/calendarList?minAccessRole=writer')
        if (!res.ok) await fail(res)
        const body = (await res.json()) as { items?: { id: string; summary: string; primary?: boolean }[] }
        return json({ calendars: (body.items ?? []).map((c) => ({ id: c.id, name: c.summary, primary: !!c.primary })) })
      }

      if (request.method === 'GET' && url.pathname === '/events') {
        const events: GCalEvent[] = []
        let pageToken: string | undefined
        let nextSyncToken: string | undefined
        const syncToken = url.searchParams.get('syncToken')
        do {
          const q = new URLSearchParams({ singleEvents: 'true', maxResults: '2500' })
          if (syncToken) q.set('syncToken', syncToken)
          else {
            q.set('timeMin', url.searchParams.get('from') ?? new Date(clock() - 7 * 86_400_000).toISOString())
            q.set('timeMax', url.searchParams.get('to') ?? new Date(clock() + 60 * 86_400_000).toISOString())
          }
          if (pageToken) q.set('pageToken', pageToken)
          const res = await google(`/calendars/${calendarId}/events?${q}`)
          if (!res.ok) await fail(res)
          const page = (await res.json()) as { items?: Record<string, unknown>[]; nextPageToken?: string; nextSyncToken?: string }
          events.push(...(page.items ?? []).map(trim))
          pageToken = page.nextPageToken
          nextSyncToken = page.nextSyncToken ?? nextSyncToken
        } while (pageToken)
        return json({ events, nextSyncToken })
      }

      if (request.method === 'POST' && url.pathname === '/events') {
        const { event } = (await request.json()) as { event: unknown }
        const res = await google(`/calendars/${calendarId}/events`, { method: 'POST', body: JSON.stringify(eventBody(event, false)) })
        if (!res.ok) await fail(res)
        return json({ id: ((await res.json()) as { id: string }).id })
      }

      const one = url.pathname.match(/^\/events\/([^/]+)$/)
      if (one && request.method === 'PATCH') {
        const { event } = (await request.json()) as { event: unknown }
        const res = await google(`/calendars/${calendarId}/events/${encodeURIComponent(one[1])}`, { method: 'PATCH', body: JSON.stringify(eventBody(event, true)) })
        if (!res.ok) await fail(res)
        return json({ id: ((await res.json()) as { id: string }).id })
      }
      if (one && request.method === 'DELETE') {
        const res = await google(`/calendars/${calendarId}/events/${encodeURIComponent(one[1])}`, { method: 'DELETE' })
        // already gone is as good as deleted
        if (!res.ok && res.status !== 404 && res.status !== 410) await fail(res)
        return json({ ok: true })
      }

      throw new HttpError(404, 'not-found')
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status)
      return json({ error: 'server-error' }, 500)
    }
  }
}

export default { fetch: createHandler() }
