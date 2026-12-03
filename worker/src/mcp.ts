// The Model Context Protocol endpoint: Claude's app calls it to list and run the meal planner's tools. Everything the tools
// read and write goes through the same data handlers the app uses (data.ts), so the same checks apply.
import { handleData } from './data'
import type { SqlDatabase } from './d1'
import { classifyRecipe, describeReason } from '../../src/lib/recipeSafety'
import { recipeNutrition } from '../../src/lib/nutrition'
import { tagLevelMap } from '../../src/lib/sensitivity'
import { daysLeft, defaultLocation, searchIngredients, todayIso } from '../../src/lib/pantry'
import { defaultExpiry } from '../../src/lib/expiry'
import { UNITS } from '../../src/lib/units'
import type { Ingredient, Recipe, RecipeIngredient, StorageLocation, Unit } from '../../src/types'

const PROTOCOL_VERSION = '2025-06-18'
const SLOTS = ['breakfast', 'lunch', 'dinner', 'snack'] as const
const LOCATIONS: StorageLocation[] = ['fridge', 'freezer', 'pantry']

/** A problem with what Claude asked for, in words it can pass on to you. */
class ToolError extends Error {}

type Args = Record<string, unknown>
type Row = Record<string, any>

/** Calls the data handler as if it were an app request, so every validation and database rule applies. */
async function api<T = any>(db: SqlDatabase, method: string, path: string, body?: unknown): Promise<T> {
  const res = await handleData(
    new Request(`https://internal${path}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
    db,
    path.split('/').filter(Boolean),
  )
  const data = (await res.json()) as T & { error?: string }
  if (!res.ok) throw new ToolError(data.error ?? `The request failed (${res.status})`)
  return data
}

const loadAll = (db: SqlDatabase, table: string) => api<Row[]>(db, 'GET', `/api/${table}`)

function str(args: Args, key: string, required = true): string | undefined {
  const v = args[key]
  if (v === undefined || v === null || v === '') {
    if (required) throw new ToolError(`"${key}" is needed`)
    return undefined
  }
  if (typeof v !== 'string') throw new ToolError(`"${key}" must be text`)
  return v.trim()
}

function num(args: Args, key: string, required = true): number | undefined {
  const v = args[key]
  if (v === undefined || v === null) {
    if (required) throw new ToolError(`"${key}" is needed`)
    return undefined
  }
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new ToolError(`"${key}" must be a number`)
  return v
}

function isoDate(args: Args, key: string, required = true): string | undefined {
  const v = str(args, key, required)
  if (v !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new ToolError(`"${key}" must be a date like 2026-12-03`)
  return v
}

function unit(args: Args, key: string): Unit {
  const v = str(args, key)!
  if (!(UNITS as string[]).includes(v)) throw new ToolError(`"${key}" must be one of ${UNITS.join(', ')}`)
  return v as Unit
}

function needConfirm(args: Args, what: string) {
  if (args.confirm !== true) throw new ToolError(`Ask the user first. Only remove ${what} after they say yes, then call again with confirm set to true.`)
}

/** Finds a food by its name or one of its other names. Unknown names are an error: foods are added in the app. */
function findFood(foods: Ingredient[], name: string): Ingredient {
  const q = name.trim().toLowerCase()
  const hit = foods.find((f) => f.name.toLowerCase() === q) ?? foods.find((f) => (f.aliases ?? []).some((a) => a.toLowerCase() === q))
  if (!hit) throw new ToolError(`No food called "${name}". Use search_foods to find the right name.`)
  return hit
}

/** Turns the ingredient lines Claude sent (food name, amount, unit) into recipe lines. */
function linesFrom(args: Args, foods: Ingredient[]): RecipeIngredient[] {
  const list = args.ingredients
  if (!Array.isArray(list) || list.length === 0) throw new ToolError('"ingredients" needs at least one line')
  return list.map((raw, i) => {
    const l = raw as Args
    const qty = num(l, 'qty')!
    if (qty <= 0) throw new ToolError(`Ingredient ${i + 1}: the amount must be more than 0`)
    return { ingredientId: findFood(foods, str(l, 'food')!).id!, qty, unit: unit(l, 'unit') }
  })
}

/** The settings row, or the app's defaults when the app has never been opened (its first start creates the row). */
async function readSettings(db: SqlDatabase): Promise<Row> {
  const defaults = { kcalTarget: 2000, proteinTarget: 100, combinedLightCapPct: 0.25, defaultLightThresholdPct: 0.15, leftoverShelfLifeDays: 4, planSlots: ['lunch', 'dinner'], timeFormat: '12h' }
  return api<Row>(db, 'GET', '/api/settings/1').catch(() => defaults)
}

async function safetyFor(db: SqlDatabase, recipe: Pick<Recipe, 'ingredients'>, foods: Ingredient[]) {
  const settings = await readSettings(db)
  const levels = tagLevelMap(await loadAll(db, 'tagSensitivities') as never)
  const byId = new Map(foods.map((f) => [f.id!, f]))
  return classifyRecipe(recipe, byId, levels, settings.combinedLightCapPct ?? 0.25, settings.defaultLightThresholdPct ?? 0.15)
}

/** A recipe as Claude reads it: its lines by food name, what it adds up to per serving, and any sensitivity warnings. */
async function recipeView(db: SqlDatabase, recipe: Recipe & Row, foods: Ingredient[]) {
  const byId = new Map(foods.map((f) => [f.id!, f]))
  const n = recipeNutrition(recipe, byId)
  const safety = await safetyFor(db, recipe, foods)
  return {
    id: recipe.id,
    title: recipe.title,
    description: recipe.description ?? null,
    servings: recipe.servings,
    servingsPerMeal: recipe.servingsPerMeal,
    estMinutes: recipe.estMinutes,
    category: recipe.category ?? null,
    cuisine: recipe.cuisine ?? null,
    ingredients: recipe.ingredients.map((l) => ({ food: byId.get(l.ingredientId)?.name ?? `food ${l.ingredientId}`, qty: l.qty, unit: l.unit })),
    steps: recipe.steps,
    kcalPerServing: Math.round(n.kcalPerServing),
    proteinPerServing: Math.round(n.proteinPerServing),
    notCounted: n.uncounted.map((i) => i.name),
    safety: { status: safety.status, notes: safety.reasons.map(describeReason) },
  }
}

type Tool = {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  run: (db: SqlDatabase, args: Args) => Promise<unknown>
}

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required })
const text = { type: 'string' }
const int = { type: 'integer' }
const numb = { type: 'number' }
const lineSchema = obj({ food: text, qty: numb, unit: { type: 'string', enum: UNITS } }, ['food', 'qty', 'unit'])

export const TOOLS: Tool[] = [
  {
    name: 'get_settings',
    description: 'Your targets (calories, protein), meal times, which meals you plan, and time format.',
    inputSchema: obj({}),
    run: async (db) => {
      const s = await readSettings(db)
      return { kcalTarget: s.kcalTarget, proteinTarget: s.proteinTarget, planSlots: s.planSlots, mealTimes: s.mealTimes, timeFormat: s.timeFormat, leftoverShelfLifeDays: s.leftoverShelfLifeDays }
    },
  },
  {
    name: 'search_foods',
    description: 'Find foods by name (or another name for them). Use the food names it returns when you write recipes or pantry items.',
    inputSchema: obj({ query: text, limit: int }, ['query']),
    run: async (db, a) => {
      const foods = await loadAll(db, 'ingredients')
      return searchIngredients(foods as Ingredient[], str(a, 'query')!, Math.min(50, num(a, 'limit', false) ?? 15)).map((f) => ({
        id: f.id,
        name: f.name,
        category: f.category,
        sensitivity: f.sensitivity,
      }))
    },
  },
  {
    name: 'list_pantry',
    description: 'What is in your pantry and fridge and freezer, with the days left before each item goes off.',
    inputSchema: obj({}),
    run: async (db) => {
      const [items, foods] = await Promise.all([loadAll(db, 'pantryItems'), loadAll(db, 'ingredients')])
      const names = new Map((foods as Ingredient[]).map((f) => [f.id!, f.name]))
      const today = todayIso()
      return items
        .map((p) => ({ id: p.id, food: names.get(p.ingredientId) ?? `food ${p.ingredientId}`, qty: p.qty, unit: p.unit, location: p.location, expiresOn: p.expiresOn, daysLeft: daysLeft(p.expiresOn, today) }))
        .sort((a, b) => a.daysLeft - b.daysLeft)
    },
  },
  {
    name: 'list_recipes',
    description: 'Your recipes, by title. Optional query matches part of a title. Use get_recipe for the full recipe.',
    inputSchema: obj({ query: text, limit: int }),
    run: async (db, a) => {
      const q = (str(a, 'query', false) ?? '').toLowerCase()
      const recipes = (await loadAll(db, 'recipes')).filter((r) => r.title.toLowerCase().includes(q))
      recipes.sort((x, y) => x.title.localeCompare(y.title))
      return recipes.slice(0, Math.min(200, num(a, 'limit', false) ?? 100)).map((r) => ({
        id: r.id,
        title: r.title,
        servings: r.servings,
        servingsPerMeal: r.servingsPerMeal,
        estMinutes: r.estMinutes,
        category: r.category ?? null,
        cuisine: r.cuisine ?? null,
        rating: r.rating ?? null,
      }))
    },
  },
  {
    name: 'get_recipe',
    description: 'One recipe in full: ingredients, steps, calories and protein per serving, and any sensitivity warnings.',
    inputSchema: obj({ id: int }, ['id']),
    run: async (db, a) => {
      const id = num(a, 'id')!
      const recipe = await api<Recipe & Row>(db, 'GET', `/api/recipes/${id}`).catch(() => {
        throw new ToolError(`No recipe with id ${id}`)
      })
      return recipeView(db, recipe, await loadAll(db, 'ingredients') as Ingredient[])
    },
  },
  {
    name: 'get_plan',
    description: 'Planned meals and grocery trips between two dates (inclusive, YYYY-MM-DD).',
    inputSchema: obj({ from: text, to: text }, ['from', 'to']),
    run: async (db, a) => {
      const from = isoDate(a, 'from')!
      const to = isoDate(a, 'to')!
      const [meals, recipes, trips] = await Promise.all([loadAll(db, 'mealPlan'), loadAll(db, 'recipes'), loadAll(db, 'trips')])
      const title = new Map(recipes.map((r) => [r.id, r.title as string]))
      return {
        meals: meals
          .filter((e) => e.date >= from && e.date <= to && e.status !== 'skipped')
          .sort((x, y) => x.date.localeCompare(y.date) || SLOTS.indexOf(x.slot) - SLOTS.indexOf(y.slot))
          .map((e) => ({
            id: e.id,
            date: e.date,
            slot: e.slot,
            status: e.status,
            what: e.constraint === 'out' ? 'Eating out' : e.recipeId != null ? title.get(e.recipeId) ?? 'Recipe deleted' : e.constraint ? `${e.constraint} (not chosen yet)` : 'Nothing planned',
            servingsPlanned: e.servingsPlanned,
            eatAt: e.eatAt ?? null,
          })),
        trips: trips.filter((t) => t.date >= from && t.date <= to).map((t) => ({ date: t.date, after: t.after, time: t.time, note: t.note ?? null })),
      }
    },
  },
  {
    name: 'create_recipe',
    description:
      'Add a new recipe. Ingredients are foods by name (use search_foods first); an unknown food is an error, not created. Quantities are raw weights or measures.',
    inputSchema: obj(
      {
        title: text,
        servings: numb,
        servingsPerMeal: numb,
        estMinutes: int,
        description: text,
        cuisine: text,
        category: text,
        ingredients: { type: 'array', items: lineSchema },
        steps: { type: 'array', items: text },
      },
      ['title', 'servings', 'estMinutes', 'ingredients', 'steps'],
    ),
    run: async (db, a) => {
      const foods = (await loadAll(db, 'ingredients')) as Ingredient[]
      const servings = num(a, 'servings')!
      if (servings <= 0) throw new ToolError('"servings" must be more than 0')
      const steps = Array.isArray(a.steps) && a.steps.every((s) => typeof s === 'string') ? (a.steps as string[]) : undefined
      if (!steps || steps.length === 0) throw new ToolError('"steps" needs at least one step')
      const row = await api<Recipe & Row>(db, 'POST', '/api/recipes', {
        title: str(a, 'title')!,
        servings,
        servingsPerMeal: num(a, 'servingsPerMeal', false) ?? 1,
        estMinutes: num(a, 'estMinutes')!,
        actualMinutesHistory: [],
        servingsEstimated: false,
        timeEstimated: false,
        description: str(a, 'description', false) ?? null,
        cuisine: str(a, 'cuisine', false) ?? null,
        category: str(a, 'category', false) ?? null,
        ingredients: linesFrom(a, foods),
        steps,
      })
      return recipeView(db, row, foods)
    },
  },
  {
    name: 'update_recipe',
    description:
      'Change a recipe. Send only what changes. Sending "ingredients" replaces the whole list. Sensitivity warnings come back with the recipe.',
    inputSchema: obj({ id: int, changes: obj({ title: text, servings: numb, servingsPerMeal: numb, estMinutes: int, description: text, cuisine: text, category: text, steps: { type: 'array', items: text }, ingredients: { type: 'array', items: lineSchema } }) }, ['id', 'changes']),
    run: async (db, a) => {
      const id = num(a, 'id')!
      const changes = (a.changes ?? {}) as Args
      const foods = (await loadAll(db, 'ingredients')) as Ingredient[]
      const fields: Row = {}
      if (changes.title !== undefined) fields.title = str(changes, 'title')
      if (changes.servings !== undefined) {
        fields.servings = num(changes, 'servings')
        fields.servingsEstimated = false
      }
      if (changes.servingsPerMeal !== undefined) fields.servingsPerMeal = num(changes, 'servingsPerMeal')
      if (changes.estMinutes !== undefined) {
        fields.estMinutes = num(changes, 'estMinutes')
        fields.timeEstimated = false
      }
      if (changes.description !== undefined) fields.description = str(changes, 'description', false) ?? null
      if (changes.cuisine !== undefined) fields.cuisine = str(changes, 'cuisine', false) ?? null
      if (changes.category !== undefined) fields.category = str(changes, 'category', false) ?? null
      if (changes.steps !== undefined) {
        if (!Array.isArray(changes.steps) || !changes.steps.every((s) => typeof s === 'string')) throw new ToolError('"steps" must be a list of text')
        fields.steps = changes.steps
      }
      if (changes.ingredients !== undefined) fields.ingredients = linesFrom(changes, foods)
      if (Object.keys(fields).length === 0) throw new ToolError('Nothing to change')
      const row = await api<Recipe & Row>(db, 'PUT', `/api/recipes/${id}`, fields).catch(() => {
        throw new ToolError(`No recipe with id ${id}`)
      })
      return recipeView(db, row, foods)
    },
  },
  {
    name: 'set_meal',
    description:
      'Put a recipe in a meal slot on a day (replacing what was there, unless it is already made). Or set eatingOut to true for a meal out. Warnings about the recipe come back with the result.',
    inputSchema: obj(
      {
        date: text,
        slot: { type: 'string', enum: [...SLOTS] },
        recipeId: int,
        servings: numb,
        eatAt: { type: 'string', description: 'HH:MM, 24-hour' },
        eatingOut: { type: 'boolean' },
      },
      ['date', 'slot'],
    ),
    run: async (db, a) => {
      const date = isoDate(a, 'date')!
      const slot = str(a, 'slot')!
      if (!(SLOTS as readonly string[]).includes(slot)) throw new ToolError(`"slot" must be one of ${SLOTS.join(', ')}`)
      const eatAt = str(a, 'eatAt', false)
      if (eatAt !== undefined && !/^\d{2}:\d{2}$/.test(eatAt)) throw new ToolError('"eatAt" must be a time like 18:30')
      const existing = (await loadAll(db, 'mealPlan')).find((e) => e.date === date && e.slot === slot)
      if (existing?.status === 'cooked') throw new ToolError('That meal is already marked made. Undo it in the app first.')

      const foods = (await loadAll(db, 'ingredients')) as Ingredient[]
      const cleared = { foods: null, outKcal: null, outProtein: null, cookDeleted: false, usedPantry: null, borrowed: null }
      let fields: Row
      let safety: unknown = null
      if (a.eatingOut === true) {
        fields = { ...cleared, recipeId: null, constraint: 'out', servingsPlanned: 1, status: 'planned' }
      } else {
        const recipeId = num(a, 'recipeId')!
        const recipe = await api<Recipe & Row>(db, 'GET', `/api/recipes/${recipeId}`).catch(() => {
          throw new ToolError(`No recipe with id ${recipeId}`)
        })
        safety = (await recipeView(db, recipe, foods)).safety
        fields = { ...cleared, recipeId, constraint: null, servingsPlanned: num(a, 'servings', false) ?? recipe.servingsPerMeal ?? 1, status: 'planned' }
      }
      if (eatAt !== undefined) fields.eatAt = eatAt

      const saved = existing
        ? await api<Row>(db, 'PUT', `/api/mealPlan/${existing.id}`, fields)
        : await api<Row>(db, 'POST', '/api/mealPlan', { date, slot, ...fields })
      return { id: saved.id, date, slot, recipeId: saved.recipeId ?? null, eatingOut: saved.constraint === 'out', servingsPlanned: saved.servingsPlanned, safety }
    },
  },
  {
    name: 'remove_meal',
    description: 'Take a meal off a day. Ask the user first; only call with confirm set to true after they say yes.',
    inputSchema: obj({ date: text, slot: { type: 'string', enum: [...SLOTS] }, confirm: { type: 'boolean' } }, ['date', 'slot', 'confirm']),
    run: async (db, a) => {
      needConfirm(a, 'a meal')
      const date = isoDate(a, 'date')!
      const slot = str(a, 'slot')!
      const existing = (await loadAll(db, 'mealPlan')).find((e) => e.date === date && e.slot === slot)
      if (!existing) return { removed: false, reason: 'Nothing was planned for that meal' }
      if (existing.status === 'cooked') throw new ToolError('That meal is already marked made. Undo it in the app first.')
      await api(db, 'DELETE', `/api/mealPlan/${existing.id}`)
      return { removed: true }
    },
  },
  {
    name: 'add_pantry_item',
    description: 'Add food you have bought to the pantry, fridge or freezer. Use search_foods for the food name. Expiry is worked out from the food unless you give expiresOn.',
    inputSchema: obj({ food: text, qty: numb, unit: { type: 'string', enum: UNITS }, location: { type: 'string', enum: LOCATIONS }, expiresOn: text }, ['food', 'qty', 'unit']),
    run: async (db, a) => {
      const foods = (await loadAll(db, 'ingredients')) as Ingredient[]
      const food = findFood(foods, str(a, 'food')!)
      const qty = num(a, 'qty')!
      if (qty <= 0) throw new ToolError('"qty" must be more than 0')
      const location = (str(a, 'location', false) as StorageLocation | undefined) ?? defaultLocation(food)
      if (!LOCATIONS.includes(location)) throw new ToolError(`"location" must be one of ${LOCATIONS.join(', ')}`)
      const today = todayIso()
      const expiresOn = isoDate(a, 'expiresOn', false) ?? defaultExpiry(food, today, location)
      const row = await api<Row>(db, 'POST', '/api/pantryItems', { ingredientId: food.id, qty, unit: unit(a, 'unit'), purchasedOn: today, expiresOn, location })
      return { id: row.id, food: food.name, qty, unit: row.unit, location, expiresOn }
    },
  },
  {
    name: 'remove_pantry_item',
    description: 'Take an item out of the pantry (used up, or thrown away). Ask the user first; only call with confirm set to true after they say yes.',
    inputSchema: obj({ id: int, confirm: { type: 'boolean' } }, ['id', 'confirm']),
    run: async (db, a) => {
      needConfirm(a, 'a pantry item')
      await api(db, 'DELETE', `/api/pantryItems/${num(a, 'id')!}`).catch(() => {
        throw new ToolError('No pantry item with that id')
      })
      return { removed: true }
    },
  },
]

// ---------- the MCP protocol (JSON-RPC over HTTP, answered with plain JSON) ----------

type RpcMessage = { jsonrpc: '2.0'; id?: string | number | null; method?: string; params?: Record<string, any> }

const rpcError = (id: RpcMessage['id'], code: number, message: string) => ({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
const rpcResult = (id: RpcMessage['id'], result: unknown) => ({ jsonrpc: '2.0', id: id ?? null, result })

async function runTool(db: SqlDatabase, name: string, args: Args) {
  const tool = TOOLS.find((t) => t.name === name)
  if (!tool) return { content: [{ type: 'text', text: `No tool called ${name}` }], isError: true }
  try {
    const result = await tool.run(db, args)
    return { content: [{ type: 'text', text: JSON.stringify(result) }] }
  } catch (e) {
    if (e instanceof ToolError) return { content: [{ type: 'text', text: e.message }], isError: true }
    return { content: [{ type: 'text', text: `Something went wrong: ${e instanceof Error ? e.message : String(e)}` }], isError: true }
  }
}

async function handleMessage(db: SqlDatabase, msg: RpcMessage): Promise<unknown | null> {
  const isRequest = msg.id !== undefined
  if (!msg.method) return isRequest ? rpcError(msg.id, -32600, 'Not a request') : null
  switch (msg.method) {
    case 'initialize':
      return rpcResult(msg.id, {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: { name: 'meal-planner', version: '1.0.0' },
        instructions:
          'Your meal planner: recipes, the pantry, the week’s plan and targets. Look things up before changing them. Ask the user before removing anything.',
      })
    case 'ping':
      return rpcResult(msg.id, {})
    case 'tools/list':
      return rpcResult(msg.id, { tools: TOOLS.map((t) => ({ name: t.name, description: t.description, inputSchema: t.inputSchema })) })
    case 'tools/call':
      return rpcResult(msg.id, await runTool(db, String(msg.params?.name ?? ''), (msg.params?.arguments ?? {}) as Args))
    default:
      // notifications (no id) get no reply; unknown requests are told so
      return isRequest ? rpcError(msg.id, -32601, `Unknown method ${msg.method}`) : null
  }
}

/** Answers one POST to /mcp: a single message or a batch. */
export async function handleMcp(request: Request, db: SqlDatabase): Promise<Response> {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json(rpcError(null, -32700, 'The body must be JSON'), { status: 400 })
  }
  const messages = (Array.isArray(body) ? body : [body]) as RpcMessage[]
  const replies = (await Promise.all(messages.map((m) => handleMessage(db, m)))).filter((r) => r !== null)
  if (replies.length === 0) return new Response(null, { status: 202 })
  return Response.json(Array.isArray(body) ? replies : replies[0])
}
