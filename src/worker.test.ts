import { beforeEach, describe, expect, it } from 'vitest'
import { createHandler, type Env } from '../worker/calendar'

const env: Env = { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'secret', GOOGLE_REFRESH_TOKEN: 'refresh', APP_SECRET: 'letmein' }

interface Call {
  url: string
  method: string
  body?: string
}
let calls: Call[]
let respond: (url: string, method: string) => Response

beforeEach(() => {
  calls = []
  respond = (url) => (url.includes('oauth2') ? Response.json({ access_token: 'tok', expires_in: 3600 }) : Response.json({}))
})
const handler = () =>
  createHandler(async (url, init) => {
    calls.push({ url, method: init?.method ?? 'GET', body: init?.body ? String(init.body) : undefined })
    return respond(url, init?.method ?? 'GET')
  })
const req = (path: string, init: RequestInit = {}, secret = 'letmein') =>
  new Request(`https://worker.test${path}`, { ...init, headers: { authorization: `Bearer ${secret}`, ...(init.headers as Record<string, string>) } })

describe('the calendar worker', () => {
  it('refuses a request without the right secret, and never reaches Google', async () => {
    const res = await handler()(req('/events', {}, 'wrong'), env)
    expect(res.status).toBe(401)
    expect(await res.json()).toEqual({ error: 'unauthorised' })
    expect(calls).toEqual([])
    expect((await handler()(new Request('https://worker.test/events'), env)).status).toBe(401)
    expect((await handler()(req('/events'), { ...env, APP_SECRET: '' })).status).toBe(401)
  })

  it('answers the browser’s preflight check', async () => {
    const res = await handler()(new Request('https://worker.test/events', { method: 'OPTIONS' }), env)
    expect(res.status).toBe(204)
    expect(res.headers.get('access-control-allow-headers')).toContain('authorization')
  })

  it('lists events for a range with only what the app needs, following pages', async () => {
    let page = 0
    respond = (url) => {
      if (url.includes('oauth2')) return Response.json({ access_token: 'tok', expires_in: 3600 })
      page++
      return Response.json(
        page === 1
          ? { items: [{ id: 'a', summary: 'Standup', start: { dateTime: '2026-12-21T09:00:00+00:00' }, end: { dateTime: '2026-12-21T09:15:00+00:00' }, attendees: [{ email: 'x@y.z' }], description: 'secret notes' }], nextPageToken: 'p2' }
          : { items: [{ id: 'b', summary: 'Lunch', start: { date: '2026-12-22' }, end: { date: '2026-12-23' }, extendedProperties: { private: { plannerBlockId: 'blk' } } }], nextSyncToken: 'sync-1' },
      )
    }
    const res = await handler()(req('/events?calendarId=cal%40group&from=2026-12-01T00:00:00Z&to=2027-01-01T00:00:00Z'), env)
    const body = (await res.json()) as { events: Record<string, unknown>[]; nextSyncToken: string }
    expect(body.nextSyncToken).toBe('sync-1')
    expect(body.events.map((e) => e.id)).toEqual(['a', 'b'])
    expect(JSON.stringify(body)).not.toMatch(/attendees|secret notes|x@y\.z/)
    expect(body.events[1]).toMatchObject({ plannerBlockId: 'blk' })
    const list = calls.filter((c) => c.url.includes('/events?'))
    expect(list[0].url).toContain('/calendars/cal%40group/events')
    expect(list[0].url).toContain('timeMin=2026-12-01')
    expect(list[0].url).toContain('singleEvents=true')
    expect(list[1].url).toContain('pageToken=p2')
  })

  it('uses a sync token for a cheap refresh, with no time range, and passes on "too old"', async () => {
    respond = (url) => (url.includes('oauth2') ? Response.json({ access_token: 'tok', expires_in: 3600 }) : Response.json({ items: [{ id: 'a', status: 'cancelled' }], nextSyncToken: 'sync-2' }))
    const ok = await handler()(req('/events?syncToken=sync-1&from=x&to=y'), env)
    expect(await ok.json()).toMatchObject({ events: [{ id: 'a', status: 'cancelled' }], nextSyncToken: 'sync-2' })
    const call = calls.find((c) => c.url.includes('/events?'))!
    expect(call.url).toContain('syncToken=sync-1')
    expect(call.url).not.toContain('timeMin')

    respond = (url) => (url.includes('oauth2') ? Response.json({ access_token: 'tok', expires_in: 3600 }) : new Response('{}', { status: 410 }))
    const gone = await handler()(req('/events?syncToken=old'), env)
    expect(gone.status).toBe(410)
  })

  it('keeps the Google token to itself and reuses it', async () => {
    const h = handler()
    await h(req('/calendars'), env)
    await h(req('/calendars'), env)
    expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(1)
    const text = await (await h(req('/calendars'), env)).text()
    expect(text).not.toMatch(/tok|refresh|secret/)
  })

  it('creates, updates and deletes events, and treats an already-deleted one as deleted', async () => {
    respond = (url, method) => (url.includes('oauth2') ? Response.json({ access_token: 'tok', expires_in: 3600 }) : method === 'DELETE' ? new Response(null, { status: 404 }) : Response.json({ id: 'g1' }))
    const h = handler()
    const created = await h(req('/events?calendarId=primary', { method: 'POST', body: JSON.stringify({ event: { summary: 'Dentist', start: { dateTime: '2026-12-21T10:00:00Z' }, end: { dateTime: '2026-12-21T11:00:00Z' }, plannerBlockId: 'b1', attendees: ['no'] } }) }), env)
    expect(await created.json()).toEqual({ id: 'g1' })
    const sent = JSON.parse(calls.find((c) => c.method === 'POST' && !c.url.includes('oauth2'))!.body!)
    expect(sent).toMatchObject({ summary: 'Dentist', extendedProperties: { private: { plannerBlockId: 'b1' } } })
    expect(sent.attendees).toBeUndefined()

    const patched = await h(req('/events/g1', { method: 'PATCH', body: JSON.stringify({ event: { summary: 'Dentist (moved)' } }) }), env)
    expect(patched.status).toBe(200)
    expect(JSON.parse(calls.find((c) => c.method === 'PATCH')!.body!)).toEqual({ summary: 'Dentist (moved)' })

    expect((await h(req('/events/g1', { method: 'DELETE' }), env)).status).toBe(200)
  })

  it('rejects a new event with no title or times', async () => {
    const res = await handler()(req('/events', { method: 'POST', body: JSON.stringify({ event: { summary: 'x' } }) }), env)
    expect(res.status).toBe(400)
  })

  it('says 404 for anything else, and 502 when Google refuses', async () => {
    expect((await handler()(req('/nope'), env)).status).toBe(404)
    respond = (url) => (url.includes('oauth2') ? new Response('{}', { status: 400 }) : Response.json({}))
    expect((await handler()(req('/calendars'), { ...env, GOOGLE_REFRESH_TOKEN: 'different' })).status).toBe(502)
  })
})
