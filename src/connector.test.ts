// The Claude connector (worker/claude), run against a stand-in for Dexie Cloud and Google Calendar's worker.
import { beforeEach, describe, expect, it } from 'vitest'
import { createConnector, type Env } from '../worker/claude/index'
import { forgetSession } from '../worker/claude/cloud'
import { fromWall, toWall } from '../worker/claude/zone'

const ORIGIN = 'https://planner.example.workers.dev'
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'
const DB = 'https://db.example'
const ZONE = 'Asia/Tokyo'
const env: Env = { OWNER_PASSPHRASE: 'open sesame please', SIGNING_KEY: 'k'.repeat(40), DEXIE_URL: DB, DEXIE_CLIENT_ID: 'id', DEXIE_CLIENT_SECRET: 'secret', PLANNER_USER: 'me@example.com', TIME_ZONE: ZONE }
const real = (date: string, time: string) => Date.parse(`${date}T${time}:00+09:00`)
const NOW = real('2026-12-28', '09:00') // a Monday; still Sunday evening in much of the world

type Row = Record<string, any>
let tables: Record<string, Map<string, Row>>
let google: { method: string; path: string; body?: Row }[]
let events: Row[]
let writes: number
const seed = (table: string, ...rows: Row[]) => (tables[table] = new Map([...(tables[table] ?? []), ...rows.map((r) => [r.id ?? r.tag, r] as const)]))
const rows = (table: string) => [...(tables[table]?.values() ?? [])]

const fakeFetch = async (url: string, init: RequestInit = {}): Promise<Response> => {
  const u = new URL(url)
  const method = init.method ?? 'GET'
  const body = init.body ? JSON.parse(String(init.body)) : undefined
  const auth = (init.headers as Record<string, string>)?.authorization
  if (u.origin === 'https://cal.example') {
    google.push({ method, path: u.pathname, body })
    return Response.json(method === 'GET' ? { events } : { id: 'g-new' })
  }
  if (u.pathname === '/token') return body.client_secret === 'secret' && body.claims.sub === 'me@example.com' ? Response.json({ accessToken: 'tok' }) : new Response('', { status: 403 })
  if (auth !== 'Bearer tok') return new Response('', { status: 401 })
  const [, , table, id] = u.pathname.split('/')
  if (method === 'GET') return tables[table] ? Response.json(rows(table)) : new Response('', { status: 404 })
  writes++
  if (method === 'DELETE') tables[table].delete(decodeURIComponent(id))
  else seed(table, ...body)
  return Response.json({})
}
const worker = createConnector(fakeFetch, () => NOW)

const b64url = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const verifier = 'verifier-'.padEnd(50, 'x')
async function form(over: Record<string, string> = {}) {
  const code_challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  return new URLSearchParams({ response_type: 'code', client_id: 'c', redirect_uri: REDIRECT, code_challenge, code_challenge_method: 'S256', state: 'xyz', passphrase: env.OWNER_PASSPHRASE!, ...over })
}
const authorize = async (over?: Record<string, string>, e = env) => worker(new Request(`${ORIGIN}/oauth/authorize`, { method: 'POST', body: await form(over) }), e)
const exchange = (code: string, code_verifier = verifier) => worker(new Request(`${ORIGIN}/oauth/token`, { method: 'POST', body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: 'c', redirect_uri: REDIRECT, code_verifier }) }), env)
const codeOf = (r: Response) => new URL(r.headers.get('Location')!).searchParams.get('code')!

let access = ''
const send = (message: unknown, bearer = access, e = env) => worker(new Request(`${ORIGIN}/mcp`, { method: 'POST', headers: { Authorization: `Bearer ${bearer}` }, body: JSON.stringify(message) }), e)
async function call(name: string, args: Row = {}, e = env) {
  const { result } = (await (await send({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }, access, e)).json()) as Row
  const text = result.content[0].text as string
  return result.isError ? { error: text } : JSON.parse(text)
}
const item = (day: Row, title: string) => day.items.find((i: Row) => i.title === title)

beforeEach(async () => {
  forgetSession()
  tables = {}
  google = []
  events = []
  writes = 0
  seed('settings', { id: 'settings', planSlots: ['dinner'], workHours: { 1: { start: '10:00', end: '17:00' } } })
  access ||= ((await (await exchange(codeOf(await authorize()))).json()) as Row).access_token
})

describe('signing in', () => {
  it('says where to sign in, and lets nobody in without it', async () => {
    const res = await send({ jsonrpc: '2.0', id: 1, method: 'tools/list' }, 'made.up')
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toContain('/.well-known/oauth-protected-resource')
    expect(await (await worker(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`), env)).json()).toMatchObject({ code_challenge_methods_supported: ['S256'] })
  })
  it('refuses a wrong passphrase, a wrong verifier, a code used as a token, and anywhere but Claude', async () => {
    expect(await (await authorize({ passphrase: 'nope' })).text()).toContain('not right')
    const code = codeOf(await authorize())
    expect((await exchange(code, 'something else')).status).toBe(400)
    expect((await send({}, code)).status).toBe(401)
    expect((await authorize({ redirect_uri: 'https://evil.example/cb' })).status).toBe(400)
    expect((await authorize({ redirect_uri: 'https://claude.ai.evil.example/cb' })).status).toBe(400)
  })
  it('stops guessing, and does not open with a short passphrase', async () => {
    const limited = { ...env, SIGN_IN_LIMIT: { limit: async () => ({ success: false }) } }
    expect(await (await authorize({}, limited)).text()).toContain('Too many tries')
    expect((await authorize({ passphrase: 'short' }, { ...env, OWNER_PASSPHRASE: 'short' })).status).toBe(503)
  })
  it('answers the handshake, and marks which tools only look', async () => {
    const init = (await (await send({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })).json()) as Row
    expect(init.result).toMatchObject({ protocolVersion: '2025-06-18', serverInfo: { name: 'day-planner' } })
    expect((await send({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202)
    const { result } = (await (await send({ jsonrpc: '2.0', id: 2, method: 'tools/list' })).json()) as Row
    expect(result.tools.filter((t: Row) => t.annotations.readOnlyHint).map((t: Row) => t.name)).toEqual(expect.arrayContaining(['get_plan', 'get_insights']))
    expect(result.tools.find((t: Row) => t.name === 'change_plan').annotations.readOnlyHint).toBe(false)
  })
})

describe('time zones', () => {
  it('there and back is the same moment, on both sides of a clock change', () => {
    for (const tz of ['Asia/Tokyo', 'Asia/Kolkata', 'UTC']) for (const t of [NOW, NOW + 90_000_000]) expect(fromWall(toWall(t, tz), tz)).toBe(t)
    for (const iso of ['2026-03-29T00:30:00Z', '2026-03-29T03:30:00Z', '2026-10-25T03:30:00Z', '2026-07-01T12:00:00Z']) {
      const t = Date.parse(iso)
      const wall = new Date(toWall(t, 'Europe/London'))
      expect(`${String(wall.getHours()).padStart(2, '0')}:${String(wall.getMinutes()).padStart(2, '0')}`).toBe(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit' }).format(t))
      expect(fromWall(wall.getTime(), 'Europe/London')).toBe(t)
    }
  })
})

describe('the plan', () => {
  it('shows the day as the screens do: today where you live, at your times', async () => {
    seed('blocks', { id: 'd', title: 'Dentist', kind: 'event', source: 'local', start: real('2026-12-28', '18:00'), durationMin: 30 })
    seed('tasks', { id: 't', title: 'Laundry', kind: 'task', date: '2026-12-28', part: 'evening', status: 'open', order: 1 }, { id: 'w', title: 'Post parcel', kind: 'task', week: '2026-12-28', status: 'open', order: 2 }, { id: 'o', title: 'Bins', kind: 'task', date: '2026-12-26', status: 'open', order: 3 })
    seed('usualMeals', { id: '1:dinner', choice: { kind: 'text', text: 'Pasta' }, backups: [] })
    seed('inbox', { id: 'i', text: 'Buy stamps', createdAt: NOW, status: 'open' })
    const plan = await call('get_plan', { days: 1 })
    expect(plan.now).toBe('2026-12-28 09:00 (Monday)')
    const [day] = plan.days
    expect(item(day, 'Dentist')).toMatchObject({ time: '18:00-18:30', type: 'appointment' })
    expect(item(day, 'Work').time).toBe('10:00-17:00')
    expect(item(day, 'Pasta')).toMatchObject({ id: '2026-12-28:dinner', type: 'dinner' })
    expect(item(day, 'Laundry')).toMatchObject({ timing: expect.stringContaining('can move'), part: 'evening' })
    expect(plan.someTimeThatWeek[0].items[0].title).toBe('Post parcel')
    expect(plan.stillOpenFromEarlierDays[0]).toMatchObject({ title: 'Bins', wasFor: '2026-12-26' })
    expect(plan.inbox[0].text).toBe('Buy stamps')
    expect(day.load.freeMin).toBeGreaterThan(0)
    expect(writes).toBe(0)
  })

  it('adds loose tasks, appointments and inbox notes, saved at the real moment', async () => {
    seed('inbox', { id: 'i', text: 'Buy stamps', createdAt: NOW, status: 'open' })
    const r = await call('add_to_plan', {
      items: [
        { title: 'Buy stamps', date: '2026-12-29', part: 'morning', inboxId: 'i' },
        { title: 'Haircut', date: '2026-12-29', time: '15:00', minutes: 45, appointment: true, prepMin: 20 },
        { title: 'Call mum', weekOf: '2026-12-30' },
      ],
    })
    expect(item(r.days[0], 'Haircut').time).toBe('15:00-15:45')
    expect(item(r.days[0], 'Buy stamps').id).toBe(r.added[0].id)
    expect(rows('blocks')).toMatchObject([{ title: 'Haircut', kind: 'event', start: real('2026-12-29', '15:00'), prepMin: 20, updatedAt: NOW }])
    expect(rows('tasks')).toMatchObject([{ title: 'Buy stamps', date: '2026-12-29', part: 'morning', status: 'open' }, { title: 'Call mum', week: '2026-12-28' }])
    expect(rows('inbox')[0].status).toBe('planned')
  })

  it('saves nothing at all when one of the changes cannot be made', async () => {
    const bad = [{ title: 'No day' }, { title: 'x', date: '2026-02-30' }, { title: 'x', date: '2026-12-01' }, { title: 'x', date: '2026-12-29', time: '9am' }, { title: 'x', date: '2026-12-29', part: 'noonish' }, { title: 'x', date: '2026-12-29', inboxId: 'nope' }]
    for (const b of bad) expect((await call('add_to_plan', { items: [{ title: 'Fine', date: '2026-12-29' }, b] })).error).toBeTruthy()
    expect(writes).toBe(0)
  })

  it('pins, lets go, moves, finishes, drops and restores', async () => {
    seed('tasks', { id: 't', title: 'Laundry', kind: 'task', date: '2026-12-28', status: 'open', order: 1 })
    const change = (c: Row) => call('change_plan', { changes: [{ id: 't', ...c }] })
    await change({ time: '19:00' })
    expect(rows('tasks')).toEqual([])
    expect(rows('blocks')[0]).toMatchObject({ id: 't', start: real('2026-12-28', '19:00') })
    await change({ date: '2026-12-30', part: 'evening' })
    expect(rows('blocks')).toEqual([])
    expect(rows('tasks')[0]).toMatchObject({ id: 't', date: '2026-12-30', part: 'evening', status: 'open' })
    await change({ action: 'drop' })
    expect(rows('tasks')[0].status).toBe('dropped')
    await change({ action: 'restore' })
    await change({ weekOf: '2027-01-05' })
    expect(rows('tasks')[0]).toMatchObject({ week: '2027-01-04', status: 'open' })
    expect(rows('tasks')[0]).not.toHaveProperty('date')
    await change({ action: 'done' })
    expect(rows('blocks')[0]).toMatchObject({ done: true, auto: true, actualEnd: NOW })
    expect((await change({ date: '2026-12-30' })).error).toContain('already done')
    expect((await call('change_plan', { changes: [{ id: 'nope', action: 'drop' }] })).error).toContain('nope')
  })

  it('changes a routine for one day only', async () => {
    seed('routines', { id: 'r', title: 'Meds', durationMin: 5, kind: 'routine', anchor: '2026-12-01', time: '09:30', active: true })
    const day = (d: string) => call('get_plan', { from: d, days: 1 }).then((p) => p.days[0])
    const id = item(await day('2026-12-28'), 'Meds').id
    await call('change_plan', { changes: [{ id, action: 'drop' }] })
    expect(item(await day('2026-12-28'), 'Meds')).toBeUndefined()
    expect(item(await day('2026-12-29'), 'Meds')).toBeTruthy()
    await call('change_plan', { changes: [{ id, action: 'restore' }] })
    expect(item(await day('2026-12-28'), 'Meds').time).toBe('09:30-09:35')
    const r = await call('save_routine', { title: 'Bins', days: ['Tuesday'], part: 'evening' })
    expect(item(r.days[1], 'Bins')).toBeTruthy()
    await call('save_routine', { id: r.id, paused: true })
    expect(tables.routines.get(r.id)).toMatchObject({ title: 'Bins', days: [2], active: false })
  })

  it('reads fields the database cleared, and keeps fields it does not know', async () => {
    seed('tasks', { id: 't', title: 'Laundry', kind: 'task', date: '2026-12-28', part: { $t: 'undefined' }, status: 'open', order: 1, realmId: 'mine' })
    await call('change_plan', { changes: [{ id: 't', title: 'Wash clothes' }] })
    expect(rows('tasks')[0]).toMatchObject({ title: 'Wash clothes', realmId: 'mine' })
    expect(rows('tasks')[0]).not.toHaveProperty('part')
  })
})

describe('Google Calendar', () => {
  beforeEach(() => seed('settings', { id: 'settings', planSlots: [], workHours: {}, calendar: { workerUrl: 'https://cal.example', secret: 'shh-secret', calendarId: 'c' } }))
  it('is seen, sent what gets a set time, and never leaks its secret', async () => {
    events = [{ id: 'e1', summary: 'Concert', start: { dateTime: '2026-12-29T19:00:00+09:00' }, end: { dateTime: '2026-12-29T21:00:00+09:00' } }]
    const plan = await call('get_plan')
    expect(item(plan.days[1], 'Concert')).toMatchObject({ time: '19:00-21:00', fromGoogle: true })
    expect((await call('change_plan', { changes: [{ id: 'gcal:e1', action: 'drop' }] })).error).toContain('Google')
    await call('add_to_plan', { items: [{ title: 'Dentist', date: '2026-12-29', time: '11:00', appointment: true }, { title: 'Loose', date: '2026-12-29' }] })
    expect(google.filter((g) => g.method === 'POST')).toMatchObject([{ body: { event: { summary: 'Dentist', start: { dateTime: '2026-12-29T02:00:00.000Z', timeZone: ZONE } } } }])
    expect(rows('blocks')[0].externalId).toBe('g-new')
    await call('change_plan', { changes: [{ id: rows('blocks')[0].id, part: 'evening', date: '2026-12-30' }] })
    expect(google.at(-2)?.method === 'DELETE' || google.at(-1)?.method === 'DELETE').toBe(true)
    for (const tool of ['get_plan', 'get_meals', 'get_routines', 'get_insights']) expect(JSON.stringify(await call(tool))).not.toContain('shh-secret')
  })
})

describe('meals', () => {
  const recipe = (id: string, over: Row = {}): Row => ({ id, title: id, servings: 6, servingsPerMeal: 1, estMinutes: 30, actualMinutesHistory: [], steps: ['Cook.'], ingredients: [], ...over })
  beforeEach(() => {
    seed('recipes', recipe('Chili', { role: 'base', keepsDays: 4 }), recipe('Nachos', { role: 'remix', baseRecipeId: 'Chili', estMinutes: 10 }), recipe('Soup'), recipe('Bread', { ingredients: [{ ingredientId: 'wheat', qty: 100, unit: 'g' }] }))
    seed('ingredients', { id: 'wheat', name: 'Wheat flour', aliases: [], category: 'grains', tags: ['gluten'], shelfLifeDays: {}, kcalPer100g: 1, proteinPer100g: 1, sensitivity: 'safe' })
    seed('tagSensitivities', { tag: 'gluten', sensitivity: 'major' })
  })
  it('swaps one day, changes the usual, and goes back', async () => {
    const set = (m: Row) => call('set_meals', { meals: [{ date: '2026-12-29', slot: 'dinner', ...m }] })
    await set({ choice: { kind: 'text', text: 'Curry' }, everyWeek: true })
    expect(rows('usualMeals')).toMatchObject([{ id: '2:dinner', choice: { text: 'Curry' } }])
    const r = await set({ choice: { kind: 'recipe', recipeId: 'Soup' } })
    expect(item(r.days[0], 'Soup')).toMatchObject({ type: 'dinner', swapped: true })
    expect(item((await set({ action: 'usual' })).days[0], 'Curry')).toBeTruthy()
    await set({ action: 'skip' })
    expect(rows('mealPlans')).toMatchObject([{ id: '2026-12-29:dinner', status: 'skipped' }])
  })
  it('never plans something unsafe, and says why', async () => {
    expect((await call('find_recipes', { query: 'bread' }))[0].warning).toContain('NOT SAFE')
    expect((await call('set_meals', { meals: [{ date: '2026-12-29', slot: 'dinner', choice: { kind: 'recipe', recipeId: 'Bread' } }] })).error).toContain('Major')
    expect(writes).toBe(0)
  })
  it('sets the weekly cook, which appears on its day', async () => {
    const m = await call('set_weekly_cook', { recipeId: 'Chili', day: 'Tuesday', part: 'evening' })
    expect(m.weeklyCook).toMatchObject({ recipe: 'Chili', day: 'Tuesday', remixes: [{ remix: 0, title: 'Nachos' }] })
    expect((await call('get_plan', { days: 2 })).days[1].items.map((i: Row) => i.type)).toContain('batch cook')
    await call('set_weekly_cook', { stop: true })
    expect(rows('batches')).toEqual([])
    expect(rows('settings')[0]).not.toHaveProperty('weeklyBatch')
  })
})

describe('insights', () => {
  it('compares estimates with real times, and looks ahead', async () => {
    const start = (d: number) => real(`2026-12-${d}`, '10:00')
    seed('blocks', ...[21, 22, 23].map((d) => ({ id: `b${d}`, title: 'Dishes', kind: 'task', source: 'local', start: start(d), durationMin: 15, done: true, actualStart: start(d), actualEnd: start(d) + 30 * 60_000 })))
    seed('tasks', { id: 'o', title: 'Tax form', kind: 'task', date: '2026-12-24', status: 'open', order: 1 })
    seed('usualMeals', { id: '0:dinner', choice: { kind: 'text', text: 'Roast' }, backups: [] })
    const r = await call('get_insights', { days: 7 })
    expect(r.done).toMatchObject({ tasks: 3, byWeekday: { Monday: 1, Tuesday: 1, Wednesday: 1, Sunday: 0 } })
    expect(r.howLongThingsTake).toEqual([{ title: 'Dishes', estimateMin: 15, usualMin: 30, samples: 3 }])
    expect(r.waiting.fromEarlierDays).toEqual([{ title: 'Tax form', since: '2026-12-24', days: 4 }])
    expect(r.nextSevenDays).toHaveLength(7)
    expect(r.nextSevenDays[0].workMin).toBe(420)
  })
  it('says so when it is new, and explains what setup is missing', async () => {
    expect((await call('get_insights')).note).toContain('little to go on')
    expect((await call('get_plan', {}, { ...env, DEXIE_CLIENT_ID: undefined })).error).toContain('DEXIE_CLIENT_ID')
    forgetSession()
    expect((await call('get_plan', {}, { ...env, DEXIE_CLIENT_SECRET: 'wrong' })).error).toContain('sign-in')
    expect((await call('get_plan', {}, { ...env, TIME_ZONE: 'Nowhere' })).error).toContain('TIME_ZONE')
  })
})
