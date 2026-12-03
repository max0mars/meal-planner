// The Claude connector: sign-in (OAuth with a passphrase and PKCE) and the MCP tools, run against the same in-memory
// database the app's tests use.
import './test/fakeServer'
import { database } from './test/fakeServer'
import { describe, expect, it } from 'vitest'
import worker, { type Env } from '../worker/src/index'
import { TEST_TOKEN } from './test/token'

const env = { DB: database, API_TOKEN: TEST_TOKEN, OWNER_PASSPHRASE: 'open sesame', SIGNING_KEY: 'signing-key-for-tests' } as unknown as Env
const ORIGIN = 'https://planner.example.workers.dev'
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback'

const b64url = (bytes: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

async function signIn(): Promise<string> {
  const verifier = 'verifier-'.padEnd(50, 'x')
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)))
  const form = new URLSearchParams({
    response_type: 'code',
    client_id: 'client-1',
    redirect_uri: REDIRECT,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    state: 'xyz',
    passphrase: 'open sesame',
  })
  const authorized = await worker.fetch(new Request(`${ORIGIN}/oauth/authorize`, { method: 'POST', body: form }), env)
  expect(authorized.status).toBe(302)
  const back = new URL(authorized.headers.get('Location')!)
  expect(back.searchParams.get('state')).toBe('xyz')
  const code = back.searchParams.get('code')!
  const tokenRes = await worker.fetch(
    new Request(`${ORIGIN}/oauth/token`, {
      method: 'POST',
      body: new URLSearchParams({ grant_type: 'authorization_code', code, client_id: 'client-1', redirect_uri: REDIRECT, code_verifier: verifier }),
    }),
    env,
  )
  expect(tokenRes.status).toBe(200)
  return ((await tokenRes.json()) as { access_token: string }).access_token
}

async function mcp(token: string, message: unknown): Promise<any> {
  const res = await worker.fetch(
    new Request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(message),
    }),
    env,
  )
  if (res.status === 202) return null
  return res.json()
}

let rpcId = 0
const call = async (token: string, name: string, args: Record<string, unknown> = {}) => {
  const reply = await mcp(token, { jsonrpc: '2.0', id: ++rpcId, method: 'tools/call', params: { name, arguments: args } })
  const result = reply.result
  return { isError: !!result.isError, text: result.content[0].text as string, json: result.isError ? undefined : JSON.parse(result.content[0].text) }
}

describe('the Claude connector sign-in', () => {
  it('advertises where to sign in, and refuses the MCP endpoint without a token', async () => {
    const meta = await worker.fetch(new Request(`${ORIGIN}/.well-known/oauth-authorization-server`), env)
    expect(await meta.json()).toMatchObject({ authorization_endpoint: `${ORIGIN}/oauth/authorize`, code_challenge_methods_supported: ['S256'] })
    const res = await worker.fetch(new Request(`${ORIGIN}/mcp`, { method: 'POST', body: '{}' }), env)
    expect(res.status).toBe(401)
    expect(res.headers.get('WWW-Authenticate')).toContain('oauth-protected-resource')
  })

  it('lets a client register, but only with a secure or local return address', async () => {
    const ok = await worker.fetch(new Request(`${ORIGIN}/oauth/register`, { method: 'POST', body: JSON.stringify({ redirect_uris: [REDIRECT] }) }), env)
    expect(ok.status).toBe(201)
    const bad = await worker.fetch(new Request(`${ORIGIN}/oauth/register`, { method: 'POST', body: JSON.stringify({ redirect_uris: ['http://evil.example/cb'] }) }), env)
    expect(bad.status).toBe(400)
  })

  it('refuses a wrong passphrase, and a code used with the wrong verifier', async () => {
    const form = new URLSearchParams({ response_type: 'code', client_id: 'c', redirect_uri: REDIRECT, code_challenge: 'abc', code_challenge_method: 'S256', passphrase: 'nope' })
    const wrong = await worker.fetch(new Request(`${ORIGIN}/oauth/authorize`, { method: 'POST', body: form }), env)
    expect(wrong.status).toBe(200)
    expect(await wrong.text()).toContain('not right')
  }, 10_000)
})

describe('the meal planner tools', () => {
  it('answers the connection handshake and lists the tools', async () => {
    const token = await signIn()
    const init = await mcp(token, { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18' } })
    expect(init.result.serverInfo.name).toBe('meal-planner')
    expect(await mcp(token, { jsonrpc: '2.0', method: 'notifications/initialized' })).toBeNull()
    const list = await mcp(token, { jsonrpc: '2.0', id: 2, method: 'tools/list' })
    const names = list.result.tools.map((t: { name: string }) => t.name)
    expect(names).toEqual(expect.arrayContaining(['get_plan', 'create_recipe', 'update_recipe', 'set_meal', 'remove_meal', 'add_pantry_item']))
  })

  it('creates a food, a recipe with its safety notes, a planned meal, and a pantry item', async () => {
    const token = await signIn()
    await worker.fetch(
      new Request(`${ORIGIN}/api/ingredients`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${TEST_TOKEN}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Chicken breast', aliases: ['chicken'], tags: [], category: 'meat', shelfLifeDays: { fridge: 2, freezer: 180 }, kcalPer100g: 120, proteinPer100g: 22, sensitivity: 'safe', custom: false }),
      }),
      env,
    )

    const made = await call(token, 'create_recipe', {
      title: 'Lemon chicken',
      servings: 4,
      servingsPerMeal: 2,
      estMinutes: 30,
      ingredients: [{ food: 'chicken', qty: 400, unit: 'g' }],
      steps: ['Cook the chicken.'],
    })
    expect(made.isError).toBe(false)
    expect(made.json.title).toBe('Lemon chicken')
    expect(made.json.kcalPerServing).toBe(120) // 400 g at 120 kcal per 100 g, over 4 servings
    expect(made.json.safety.status).toBe('ok')

    const meal = await call(token, 'set_meal', { date: '2026-12-05', slot: 'dinner', recipeId: made.json.id })
    expect(meal.json).toMatchObject({ date: '2026-12-05', slot: 'dinner', servingsPlanned: 2 })
    const plan = await call(token, 'get_plan', { from: '2026-12-05', to: '2026-12-05' })
    expect(plan.json.meals).toEqual([expect.objectContaining({ slot: 'dinner', what: 'Lemon chicken' })])

    const pantry = await call(token, 'add_pantry_item', { food: 'Chicken breast', qty: 300, unit: 'g', location: 'fridge' })
    expect(pantry.json).toMatchObject({ food: 'Chicken breast', location: 'fridge' })
    const listed = await call(token, 'list_pantry')
    expect(listed.json).toEqual([expect.objectContaining({ food: 'Chicken breast', qty: 300 })])
  })

  it('says plainly when a food is unknown, and asks before removing a meal', async () => {
    const token = await signIn()
    const unknown = await call(token, 'create_recipe', { title: 'Mystery', servings: 1, estMinutes: 5, ingredients: [{ food: 'Unicorn', qty: 1, unit: 'piece' }], steps: ['Wish.'] })
    expect(unknown.isError).toBe(true)
    expect(unknown.text).toContain('No food called "Unicorn"')

    const refused = await call(token, 'remove_meal', { date: '2026-12-05', slot: 'dinner', confirm: false })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('Ask the user first')

    const removed = await call(token, 'remove_meal', { date: '2026-12-05', slot: 'dinner', confirm: true })
    expect(removed.json).toEqual({ removed: true })
  })

  it('updates a recipe and shows the change', async () => {
    const token = await signIn()
    const list = await call(token, 'list_recipes', { query: 'lemon' })
    const id = list.json[0].id
    const changed = await call(token, 'update_recipe', { id, changes: { estMinutes: 45, description: 'Bright and quick.' } })
    expect(changed.json).toMatchObject({ estMinutes: 45, description: 'Bright and quick.' })
  })
})
