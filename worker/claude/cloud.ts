// Reads and writes the planner's data in Dexie Cloud, as you. Whatever is written here reaches every screen by the app's
// normal sync.
import { ToolError } from './errors'
import { fromWall, toWall } from './zone'
import type { Batch, Ingredient, Leftover, MealLog, MealPlan, PantryItem, Recipe, Settings, TagSensitivity, UsualMeal } from '../../src/types'
import type { InboxItem, LooseTask, Routine, TimeBlock } from '../../src/time/types'

export interface CloudEnv {
  /** The Dexie Cloud database address. */
  DEXIE_URL?: string
  DEXIE_CLIENT_ID?: string
  DEXIE_CLIENT_SECRET?: string
  /** The email you sign in to sync with. */
  PLANNER_USER?: string
  /** Where you live, such as Europe/London. */
  TIME_ZONE?: string
}

export interface Tables {
  blocks: TimeBlock
  tasks: LooseTask
  routines: Routine
  inbox: InboxItem
  usualMeals: UsualMeal
  mealPlans: MealPlan
  leftovers: Leftover
  batches: Batch
  recipes: Recipe
  mealLogs: MealLog
  settings: Settings
  ingredients: Ingredient
  pantryItems: PantryItem
  tagSensitivities: TagSensitivity
}
export type TableName = keyof Tables
type Row = Record<string, unknown>
export type FetchFn = (url: string, init?: RequestInit) => Promise<Response>

/** Fields that hold a moment, which are moved to and from your time zone. */
const MOMENTS: Partial<Record<TableName, string[]>> = { blocks: ['start', 'actualStart', 'actualEnd'], mealPlans: ['snoozedUntil'], mealLogs: ['at'] }
const keyOf = (table: TableName, row: Row) => String(table === 'tagSensitivities' ? row.tag : row.id)

/** Dexie Cloud writes a cleared field as a marker object. Here it is simply not there. */
function clean<T>(v: T): T {
  if (Array.isArray(v)) return v.map(clean) as T
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.entries(v)
        .filter(([, x]) => x !== undefined && !(x && typeof x === 'object' && (x as Row).$t === 'undefined'))
        .map(([k, x]) => [k, clean(x)]),
    ) as T
  }
  return v
}

const readRows = (text: string): Row[] => {
  const rows = JSON.parse(text) as Row[]
  return text.includes('"$t"') ? rows.map(clean) : rows
}

/** A sign-in lasts an hour, so it is kept between requests. */
let session: { key: string; token: string; until: number } | null = null
export const forgetSession = () => {
  session = null
}

/** One request's view of your data. Changes collect here and are sent together by `save`. */
export class Planner {
  readonly tz: string
  /** Now, on the wall where you live. */
  readonly now: number
  private raw = new Map<TableName, Map<string, Row>>()
  private rows = new Map<TableName, Map<string, Row>>()
  private loading = new Map<TableName, Promise<void>>()
  private puts = new Map<TableName, Set<string>>()
  private gone = new Map<TableName, Set<string>>()
  private env: CloudEnv
  private fetchFn: FetchFn
  /** Now, really. */
  readonly realNow: number

  constructor(env: CloudEnv, fetchFn: FetchFn, realNow: number) {
    this.env = env
    this.fetchFn = fetchFn
    this.realNow = realNow
    this.tz = env.TIME_ZONE!
    this.now = toWall(realNow, this.tz)
  }

  private async token(): Promise<string> {
    const { DEXIE_URL, DEXIE_CLIENT_ID, DEXIE_CLIENT_SECRET, PLANNER_USER } = this.env
    const key = `${DEXIE_URL}|${DEXIE_CLIENT_ID}|${PLANNER_USER}`
    if (session?.key === key && session.until > this.realNow) return session.token
    const res = await this.fetchFn(`${DEXIE_URL}/token`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ grant_type: 'client_credentials', scopes: ['ACCESS_DB'], client_id: DEXIE_CLIENT_ID, client_secret: DEXIE_CLIENT_SECRET, claims: { sub: PLANNER_USER, email: PLANNER_USER, name: PLANNER_USER } }),
    })
    if (!res.ok) throw new ToolError(`The planner's database did not accept the connector's sign-in (${res.status}). Its keys may need setting up again.`)
    const { accessToken } = (await res.json()) as { accessToken: string }
    session = { key, token: accessToken, until: this.realNow + 50 * 60_000 }
    return accessToken
  }

  private async call(path: string, init: RequestInit = {}): Promise<Response> {
    const res = await this.fetchFn(`${this.env.DEXIE_URL}/my/${path}`, { ...init, headers: { authorization: `Bearer ${await this.token()}`, 'content-type': 'application/json' } })
    if (res.status === 401) forgetSession()
    return res
  }

  private load(table: TableName): Promise<void> {
    let p = this.loading.get(table)
    if (!p) {
      p = (async () => {
        const res = await this.call(table)
        // a table no screen has synced yet does not exist there
        const list = res.status === 404 ? [] : res.ok ? readRows(await res.text()) : null
        if (!list) throw new ToolError(`Could not read the planner's ${table} (${res.status}). Try again in a moment.`)
        const raw = new Map<string, Row>()
        const rows = new Map<string, Row>()
        for (const row of list) {
          const id = keyOf(table, row)
          raw.set(id, row)
          rows.set(id, this.shift(table, row))
        }
        this.raw.set(table, raw)
        this.rows.set(table, rows)
      })()
      this.loading.set(table, p)
    }
    return p
  }

  private shift(table: TableName, row: Row): Row {
    const out = { ...row }
    for (const f of MOMENTS[table] ?? []) {
      const v = row[f]
      if (typeof v === 'number') out[f] = toWall(v, this.tz)
      else if (typeof v === 'string' && !Number.isNaN(Date.parse(v))) out[f] = new Date(toWall(Date.parse(v), this.tz)).toISOString()
    }
    return out
  }

  /** The row as it is saved. A moment that did not change keeps its exact old value. */
  private unshift(table: TableName, row: Row): Row {
    const out = clean(row)
    const before = this.raw.get(table)?.get(keyOf(table, row))
    const shown = before && this.shift(table, before)
    for (const f of MOMENTS[table] ?? []) {
      const v = out[f]
      if (v == null) continue
      if (shown && shown[f] === v) out[f] = before![f]
      else if (typeof v === 'number') out[f] = fromWall(v, this.tz)
    }
    return out
  }

  async all<T extends TableName>(table: T): Promise<Tables[T][]> {
    await this.load(table)
    return [...this.rows.get(table)!.values()] as unknown as Tables[T][]
  }

  async get<T extends TableName>(table: T, id: string): Promise<Tables[T] | undefined> {
    await this.load(table)
    return this.rows.get(table)!.get(id) as unknown as Tables[T] | undefined
  }

  async put<T extends TableName>(table: T, row: Tables[T]): Promise<void> {
    await this.load(table)
    const id = keyOf(table, row as unknown as Row)
    this.rows.get(table)!.set(id, clean(row) as unknown as Row)
    this.gone.get(table)?.delete(id)
    this.puts.set(table, (this.puts.get(table) ?? new Set()).add(id))
  }

  async delete(table: TableName, id: string): Promise<void> {
    await this.load(table)
    this.rows.get(table)!.delete(id)
    this.puts.get(table)?.delete(id)
    if (this.raw.get(table)!.has(id)) this.gone.set(table, (this.gone.get(table) ?? new Set()).add(id))
  }

  /** The blocks being saved, before and after, in real time: what Google Calendar needs to hear about. */
  blockChanges(): { before?: TimeBlock; after?: TimeBlock }[] {
    const ids = new Set([...(this.puts.get('blocks') ?? []), ...(this.gone.get('blocks') ?? [])])
    return [...ids].map((id) => {
      const row = this.rows.get('blocks')!.get(id)
      return { before: this.raw.get('blocks')!.get(id) as TimeBlock | undefined, after: row && (this.unshift('blocks', row) as unknown as TimeBlock) }
    })
  }

  /** Sends every change. New and changed rows go first, so stopping half way never loses anything. */
  async save(): Promise<void> {
    for (const [table, ids] of this.puts) {
      if (ids.size === 0) continue
      const body = [...ids].map((id) => ({ ...this.unshift(table, this.rows.get(table)!.get(id)!), updatedAt: this.realNow }))
      const res = await this.call(table, { method: 'POST', body: JSON.stringify(body) })
      if (!res.ok) throw new ToolError(`Saving to the planner did not work (${res.status}). Look at the plan again before retrying: part of it may be saved.`)
    }
    for (const [table, ids] of this.gone) {
      for (const id of ids) {
        const res = await this.call(`${table}/${encodeURIComponent(id)}`, { method: 'DELETE' })
        if (!res.ok && res.status !== 404) throw new ToolError(`Saving to the planner did not work (${res.status}). Look at the plan again before retrying: part of it may be saved.`)
      }
    }
    this.puts.clear()
    this.gone.clear()
  }
}
