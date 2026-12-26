// What Claude can do with the planner. Each tool either only looks, or makes a set of changes that are saved together: when one
// of them cannot be done, none of them are.
import { classifyRecipe, describeReason, type RecipeSafety } from '../../src/lib/recipeSafety'
import { tagLevelMap } from '../../src/lib/sensitivity'
import { addDays } from '../../src/lib/expiry'
import { newId } from '../../src/lib/ids'
import { eatFirst, portionName, portionWhen } from '../../src/lib/portions'
import { choiceLabel, remixesFor, usualId } from '../../src/lib/usualWeek'
import { isoDateOf } from '../../src/time/blocks'
import { DAY_PARTS, type DayPart } from '../../src/time/types'
import { DEFAULT_DAY_HOURS } from '../../src/time/schedule'
import { resolveWorkHours } from '../../src/time/workHours'
import type { MealChoice, MealSlot, Recipe } from '../../src/types'
import type { FetchFn, Planner } from './cloud'
import { addItem, changeItem, changeMeal, refreshCook, save, saveRoutine, type ItemChange, type MealChange, type NewItem } from './edit'
import { ToolError } from './errors'
import { planInsights } from './insights'
import { WEEKDAYS, dayData, planView, readSettings, viewDays } from './view'

type Args = Record<string, unknown>
export interface Tool {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  readOnly?: boolean
  run: (p: Planner, args: Args, fetchFn: FetchFn) => Promise<unknown>
}

const SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner', 'snack']
const MAX_DAYS = 14
const MAX_CHANGES = 40

// ---------- reading what Claude sent ----------

function text(a: Args, key: string): string | undefined {
  const v = a[key]
  if (v == null || v === '') return undefined
  if (typeof v !== 'string') throw new ToolError(`"${key}" must be text.`)
  return v.trim() || undefined
}
function need<T>(v: T | undefined, key: string): T {
  if (v === undefined) throw new ToolError(`"${key}" is needed.`)
  return v
}
function whole(a: Args, key: string, min: number, max: number): number | undefined {
  const v = a[key]
  if (v == null) return undefined
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new ToolError(`"${key}" must be a whole number from ${min} to ${max}.`)
  return v
}
function flag(a: Args, key: string): boolean | undefined {
  const v = a[key]
  if (v == null) return undefined
  if (typeof v !== 'boolean') throw new ToolError(`"${key}" must be true or false.`)
  return v
}
function date(a: Args, key: string): string | undefined {
  const v = text(a, key)
  if (v === undefined) return undefined
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(v) ? Date.parse(`${v}T00:00:00Z`) : NaN
  if (Number.isNaN(ms) || new Date(ms).toISOString().slice(0, 10) !== v) throw new ToolError(`"${key}" must be a real date like 2026-12-03.`)
  return v
}
function clock(a: Args, key: string): string | undefined {
  const v = text(a, key)
  if (v !== undefined && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) throw new ToolError(`"${key}" must be a 24-hour time like 09:30 or 17:00.`)
  return v
}
function oneOf<T extends string>(a: Args, key: string, options: readonly T[]): T | undefined {
  const v = text(a, key)
  if (v !== undefined && !(options as readonly string[]).includes(v)) throw new ToolError(`"${key}" must be one of: ${options.join(', ')}.`)
  return v as T | undefined
}
const weekday = (a: Args, key: string) => {
  const v = oneOf(a, key, WEEKDAYS)
  return v === undefined ? undefined : WEEKDAYS.indexOf(v)
}
function list(a: Args, key: string): Args[] {
  const v = a[key]
  if (!Array.isArray(v) || v.length === 0 || !v.every((x) => x && typeof x === 'object')) throw new ToolError(`"${key}" needs at least one entry.`)
  if (v.length > MAX_CHANGES) throw new ToolError(`Send at most ${MAX_CHANGES} at a time.`)
  return v as Args[]
}

const extras = (a: Args) => ({ minutes: whole(a, 'minutes', 1, 1440), important: flag(a, 'important'), okAtWork: flag(a, 'okAtWork'), prepMin: whole(a, 'prepMin', 0, 240) })
const placement = (a: Args) => ({ date: date(a, 'date'), part: oneOf(a, 'part', DAY_PARTS) as DayPart | undefined, time: clock(a, 'time'), weekOf: date(a, 'weekOf') })
/** Leaves out what was not sent, so it is not taken as "clear this". */
const sent = <T extends object>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T

// ---------- describing the input ----------

const obj = (properties: Record<string, unknown>, required: string[] = []) => ({ type: 'object', properties, required, additionalProperties: false })
const t = (description: string) => ({ type: 'string', description })
const n = (description: string) => ({ type: 'integer', description })
const yes = (description: string) => ({ type: 'boolean', description })
const pick = (options: readonly string[], description: string) => ({ type: 'string', enum: options, description })
const many = (items: unknown) => ({ type: 'array', items, minItems: 1, maxItems: MAX_CHANGES })

const PLACE = {
  date: t('YYYY-MM-DD'),
  part: pick(DAY_PARTS, 'Part of the day. The app then picks a time that fits. Usually better than an exact time.'),
  time: t('HH:MM, 24-hour. Only when it really must be at that time.'),
  weekOf: t('Any date in the week it should happen in, when no day has been chosen. Instead of date.'),
}
const DETAILS = {
  minutes: n('How long it takes. Leave out to use what it usually takes.'),
  important: yes('Must not be forgotten: reminders repeat until answered.'),
  okAtWork: yes('Can be done during work hours.'),
  prepMin: n('Minutes needed to get ready or travel first. The reminder comes that much earlier.'),
}
const CHOICE = obj(
  {
    kind: pick(['batch', 'recipe', 'text', 'flexible'], 'batch: a portion of the weekly batch cook. recipe: one recipe. text: anything in words, such as takeout. flexible: decide on the day.'),
    recipeId: t('For recipe: an id from find_recipes.'),
    text: t('For text.'),
    remix: n('For batch: which quick way of eating it, a number from get_meals. Leave out for the plain portion.'),
  },
  ['kind'],
)

// ---------- meals ----------

async function safetyCheck(p: Planner): Promise<(r: Recipe) => RecipeSafety> {
  const [foods, tags, settings] = await Promise.all([p.all('ingredients'), p.all('tagSensitivities'), readSettings(p)])
  const byId = new Map(foods.map((f) => [f.id, f]))
  const levels = tagLevelMap(tags)
  return (r) => classifyRecipe(r, byId, levels, settings.combinedLightCapPct, settings.defaultLightThresholdPct)
}
const safetyNote = (s: RecipeSafety) => (s.status === 'ok' ? undefined : `${s.status === 'excluded' ? 'NOT SAFE for this user' : 'Contains a food they are lightly sensitive to'}: ${s.reasons.map(describeReason).join('; ')}`)

async function choice(p: Planner, raw: unknown): Promise<MealChoice | undefined> {
  if (raw == null) return undefined
  if (typeof raw !== 'object') throw new ToolError('"choice" must be an object with a kind.')
  const a = raw as Args
  const kind = need(oneOf(a, 'kind', ['batch', 'recipe', 'text', 'flexible'] as const), 'kind')
  if (kind === 'flexible') return { kind }
  if (kind === 'text') return { kind, text: need(text(a, 'text'), 'text') }
  if (kind === 'recipe') {
    const recipeId = need(text(a, 'recipeId'), 'recipeId')
    const r = await p.get('recipes', recipeId)
    if (!r) throw new ToolError(`No recipe with the id ${recipeId}. Use find_recipes.`)
    const safety = (await safetyCheck(p))(r)
    if (safety.status === 'excluded') throw new ToolError(`"${r.title}" was not planned. ${safetyNote(safety)}`)
    return { kind, recipeId }
  }
  const { weeklyBatch } = await readSettings(p)
  if (!weeklyBatch) throw new ToolError('There is no weekly batch cook yet. Set one with set_weekly_cook first, or choose something else.')
  const remix = whole(a, 'remix', 0, 50)
  const ways = remixesFor(weeklyBatch.recipeId, await p.all('recipes'))
  if (remix !== undefined && remix >= ways.length) throw new ToolError(`There is no remix ${remix}. get_meals lists them.`)
  return { kind, ...(remix !== undefined ? { remix } : {}) }
}

async function mealsView(p: Planner) {
  const [usual, recipes, portions, settings] = await Promise.all([p.all('usualMeals'), p.all('recipes'), p.all('leftovers'), readSettings(p)])
  const byId = new Map(recipes.map((r) => [r.id, r]))
  const today = isoDateOf(p.now)
  const weekly = settings.weeklyBatch
  const label = (c: MealChoice) => choiceLabel(c, { recipes: byId, weekly })
  return {
    mealsPlanned: settings.planSlots,
    mealTimes: settings.mealTimes,
    usualWeek: WEEKDAYS.map((name, day) => ({
      weekday: name,
      meals: Object.fromEntries(SLOTS.map((slot) => [slot, usual.find((u) => u.id === usualId(day, slot))] as const).filter(([, u]) => u).map(([slot, u]) => [slot, { usual: label(u!.choice), backups: u!.backups.map(label) }])),
    })).filter((d) => Object.keys(d.meals).length > 0),
    weeklyCook: weekly ? { recipeId: weekly.recipeId, recipe: byId.get(weekly.recipeId)?.title, day: WEEKDAYS[weekly.day], part: weekly.part, remixes: remixesFor(weekly.recipeId, recipes).map((r, i) => ({ remix: i, title: r.title, minutes: r.estMinutes })) } : null,
    recipesMadeForBatches: recipes.filter((r) => r.role === 'base').map((r) => ({ id: r.id, title: r.title, minutes: r.estMinutes, servings: r.servings })),
    portionsReady: eatFirst(portions.filter((x) => x.servingsLeft > 0)).map((x) => ({ name: portionName(x, byId), portions: x.servingsLeft, where: x.location ?? 'fridge', when: portionWhen(x, today) })),
  }
}

/** The changed days as they are now, so Claude can see what its change did. */
async function after(p: Planner, dates: string[], fetchFn: FetchFn, more: object = {}) {
  const warning = await save(p, fetchFn)
  const today = isoDateOf(p.now)
  const days = [...new Set(dates)].filter((d) => d >= today).sort().slice(0, MAX_DAYS)
  if (days.length === 0) return { saved: true, ...more, ...(warning ? { warning } : {}) }
  const { data } = await dayData(p, days, fetchFn)
  return { saved: true, ...more, ...(warning ? { warning } : {}), days: viewDays(p, data, days) }
}

// ---------- the tools ----------

export const TOOLS: Tool[] = [
  {
    name: 'get_plan',
    title: 'Look at the plan',
    readOnly: true,
    description:
      'The plan for some days, with the times shown on the screens: appointments, work, tasks, routines and meals, how full each day is, what does not fit, things for "some time that week", things still open from earlier days, and the inbox. Call this before planning, and to get the ids other tools need.',
    inputSchema: obj({ from: t('First day, YYYY-MM-DD. Leave out for today.'), days: n(`How many days, 1 to ${MAX_DAYS}. Leave out for 7.`) }),
    run: (p, a, f) => {
      const from = date(a, 'from') ?? isoDateOf(p.now)
      const count = whole(a, 'days', 1, MAX_DAYS) ?? 7
      return planView(p, Array.from({ length: count }, (_, i) => addDays(from, i)), f)
    },
  },
  {
    name: 'add_to_plan',
    title: 'Add to the plan',
    description:
      'Adds tasks and appointments. Give a task a date and usually a part of the day, and the app finds it a time; or weekOf when any day will do. Use an exact time only for appointments and things that must happen then. To plan something from the inbox, pass its inboxId. Returns the changed days: check nothing is in doesNotFit.',
    inputSchema: obj(
      { items: many(obj({ title: t('Short and concrete, such as "Call the dentist".'), ...PLACE, ...DETAILS, appointment: yes('True for an appointment with someone. Needs a time.'), inboxId: t('The inbox item this came from.'), routineId: t('For a routine with no set day: its id from get_routines.') }, ['title'])) },
      ['items'],
    ),
    run: async (p, a, f) => {
      const dates: string[] = []
      const added: { id: string; title: string }[] = []
      for (const [i, raw] of list(a, 'items').entries()) {
        const item: NewItem = sent({ title: need(text(raw, 'title'), 'title'), ...placement(raw), ...extras(raw), appointment: flag(raw, 'appointment'), inboxId: text(raw, 'inboxId'), routineId: text(raw, 'routineId') })
        if (item.routineId && !(await p.get('routines', item.routineId))) throw new ToolError(`No routine with the id ${item.routineId}.`)
        const r = await addItem(p, item, p.now + i)
        added.push({ id: r.id, title: item.title })
        if (r.date) dates.push(r.date)
      }
      return after(p, dates, f, { added })
    },
  },
  {
    name: 'change_plan',
    title: 'Change the plan',
    description:
      'Moves, edits, starts, finishes or drops things already in the plan, by id from get_plan. To move: date, part, time or weekOf. Giving only a part lets the app choose the time again. Dropping a routine skips it for that day only. A dropped thing can be brought back with restore and the same id. Meals are changed with set_meals. Things from Google Calendar can only be changed there.',
    inputSchema: obj(
      { changes: many(obj({ id: t('From get_plan.'), ...PLACE, title: t('A new title.'), ...DETAILS, action: pick(['done', 'not_done', 'start', 'drop', 'restore'], 'Mark it instead of moving it.') }, ['id'])) },
      ['changes'],
    ),
    run: async (p, a, f) => {
      const dates: string[] = []
      for (const raw of list(a, 'changes')) {
        const c: ItemChange = sent({ id: need(text(raw, 'id'), 'id'), title: text(raw, 'title'), ...placement(raw), ...extras(raw), action: oneOf(raw, 'action', ['done', 'not_done', 'start', 'drop', 'restore'] as const) })
        dates.push(...(await changeItem(p, c)))
      }
      return after(p, dates, f)
    },
  },
  {
    name: 'get_meals',
    title: 'Look at the usual meals',
    readOnly: true,
    description: 'The usual week of meals (it repeats), the weekly batch cook and quick ways to eat it, recipes made for batch cooking, and portions ready to eat. What is planned on particular days is in get_plan.',
    inputSchema: obj({}),
    run: (p) => mealsView(p),
  },
  {
    name: 'set_meals',
    title: 'Change meals',
    description:
      'Changes meals: a swap for one day, skip, or back to the usual. With everyWeek the usual week itself changes for that weekday; only do that when the user asks for it. Eaten meals are ticked off in the app, where the food is also counted.',
    inputSchema: obj(
      { meals: many(obj({ date: t('YYYY-MM-DD. With everyWeek, any date on that weekday.'), slot: pick(SLOTS, 'Which meal.'), choice: CHOICE, action: pick(['skip', 'usual'], 'Instead of a choice: skip it, or go back to the usual.'), everyWeek: yes('Change it for good.'), backups: { type: 'array', items: CHOICE, maxItems: 2, description: 'With everyWeek: up to two easy fallbacks.' } }, ['date', 'slot'])) },
      ['meals'],
    ),
    run: async (p, a, f) => {
      const dates: string[] = []
      for (const raw of list(a, 'meals')) {
        const backups = Array.isArray(raw.backups) ? (await Promise.all(raw.backups.map((b) => choice(p, b)))).filter((b): b is MealChoice => !!b) : undefined
        const m: MealChange = { date: need(date(raw, 'date'), 'date'), slot: need(oneOf(raw, 'slot', SLOTS), 'slot'), choice: await choice(p, raw.choice), action: oneOf(raw, 'action', ['skip', 'usual'] as const), everyWeek: flag(raw, 'everyWeek'), backups }
        await changeMeal(p, m)
        dates.push(m.date)
      }
      await refreshCook(p)
      return after(p, dates, f)
    },
  },
  {
    name: 'set_weekly_cook',
    title: 'Set the weekly batch cook',
    description: 'Sets the one big cook that repeats every week and feeds the "batch" meals, or stops it. Ask the user first.',
    inputSchema: obj({ recipeId: t('A batch recipe from get_meals.'), day: pick(WEEKDAYS, 'The day to cook.'), part: pick(DAY_PARTS, 'Part of that day. Leave out for the afternoon.'), stop: yes('True to have no weekly cook.') }),
    run: async (p, a, f) => {
      const row = await p.get('settings', 'settings')
      if (!row) throw new ToolError('Open the planner once first, so its settings exist.')
      if (flag(a, 'stop')) await p.put('settings', { ...row, weeklyBatch: undefined })
      else {
        const c = await choice(p, { kind: 'recipe', recipeId: a.recipeId })
        const day = need(weekday(a, 'day'), 'day')
        await p.put('settings', { ...row, weeklyBatch: { recipeId: (c as { recipeId: string }).recipeId, day, part: (oneOf(a, 'part', DAY_PARTS) ?? 'afternoon') as DayPart } })
      }
      await refreshCook(p, true)
      await save(p, f)
      return { saved: true, ...(await mealsView(p)) }
    },
  },
  {
    name: 'find_recipes',
    title: 'Find recipes',
    readOnly: true,
    description: 'Finds recipes by words in the title, kind or cuisine, quickest first, with a warning when one does not suit the user\'s food sensitivities. Never suggest one marked NOT SAFE.',
    inputSchema: obj({ query: t('Words to look for. Leave out for the quickest recipes.'), maxMinutes: n('Only ones this quick.'), limit: n('1 to 40. Leave out for 15.') }),
    run: async (p, a) => {
      const words = (text(a, 'query') ?? '').toLowerCase().split(/\s+/).filter(Boolean)
      const max = whole(a, 'maxMinutes', 1, 1440) ?? Infinity
      const check = await safetyCheck(p)
      return (await p.all('recipes'))
        .filter((r) => r.rating !== 'dislike' && r.estMinutes <= max && words.every((w) => `${r.title} ${r.category ?? ''} ${r.cuisine ?? ''}`.toLowerCase().includes(w)))
        .sort((x, y) => x.estMinutes - y.estMinutes || x.title.localeCompare(y.title))
        .slice(0, whole(a, 'limit', 1, 40) ?? 15)
        .map((r) => sent({ id: r.id, title: r.title, minutes: r.estMinutes, servings: r.servings, for: r.role, liked: r.rating === 'like' || undefined, about: r.description, warning: safetyNote(check(r)) }))
    },
  },
  {
    name: 'get_recipe',
    title: 'Read a recipe',
    readOnly: true,
    description: 'One recipe in full: ingredients, steps and any food-sensitivity warning.',
    inputSchema: obj({ id: t('From find_recipes or get_meals.') }, ['id']),
    run: async (p, a) => {
      const r = await p.get('recipes', need(text(a, 'id'), 'id'))
      if (!r) throw new ToolError('No recipe with that id.')
      const foods = new Map((await p.all('ingredients')).map((f) => [f.id, f.name]))
      return sent({
        id: r.id, title: r.title, about: r.description, minutes: r.estMinutes, handsOnMinutes: r.activeMinutes, servings: r.servings, keepsDays: r.keepsDays, freezes: r.freezes,
        ingredients: r.ingredients.map((l) => sent({ food: l.label ?? foods.get(l.ingredientId) ?? 'unknown food', qty: l.qty, unit: l.unit, optional: l.optional })),
        steps: r.steps, warning: safetyNote((await safetyCheck(p))(r)),
      })
    },
  },
  {
    name: 'get_pantry',
    title: 'Look in the pantry',
    readOnly: true,
    description: 'Food in the house, what goes off soonest first.',
    inputSchema: obj({}),
    run: async (p) => {
      const foods = new Map((await p.all('ingredients')).map((f) => [f.id, f.name]))
      return (await p.all('pantryItems')).sort((x, y) => x.expiresOn.localeCompare(y.expiresOn)).slice(0, 100).map((i) => ({ food: foods.get(i.ingredientId) ?? 'unknown food', qty: i.qty, unit: i.unit, where: i.location, useBy: i.expiresOn }))
    },
  },
  {
    name: 'get_routines',
    title: 'Look at routines and hours',
    readOnly: true,
    description: 'Things that repeat (medication, chores, bills), and the hours the planner works with: work, parts of the day and meal times. The hours are changed in the app\'s Settings.',
    inputSchema: obj({}),
    run: async (p) => {
      const settings = await readSettings(p)
      const work = resolveWorkHours(settings.workHours)
      return {
        routines: (await p.all('routines')).map((r) => sent({ id: r.id, title: r.title, minutes: r.durationMin, days: r.days?.map((d) => WEEKDAYS[d]), everyNDays: r.everyNDays, time: r.time, part: r.part, important: r.important, paused: !r.active || undefined, onlyWhenPicked: (!r.time && !r.part) || undefined })),
        workHours: Object.fromEntries(WEEKDAYS.map((d, i) => [d, work[i] ?? 'off'])),
        dayParts: settings.dayHours ?? DEFAULT_DAY_HOURS,
        mealTimes: settings.mealTimes,
      }
    },
  },
  {
    name: 'save_routine',
    title: 'Add or change a routine',
    description: 'Adds something that repeats, or changes one when given its id. With no days and no everyNDays it is every day. Give a part of the day or a time so it shows by itself.',
    inputSchema: obj({ id: t('To change one: its id from get_routines.'), title: t('What it is.'), minutes: n('How long it takes.'), days: { type: 'array', items: { type: 'string', enum: WEEKDAYS } }, everyNDays: n('Or every this many days, 1 to 365.'), part: PLACE.part, time: t('Or an exact time, HH:MM.'), important: DETAILS.important, paused: yes('True stops it without removing it.') }),
    run: async (p, a, f) => {
      let days: number[] | undefined
      if (a.days != null) {
        if (!Array.isArray(a.days) || !a.days.every((d) => WEEKDAYS.includes(d as string))) throw new ToolError(`"days" must be a list from: ${WEEKDAYS.join(', ')}.`)
        days = [...new Set((a.days as string[]).map((d) => WEEKDAYS.indexOf(d)))].sort()
      }
      const paused = flag(a, 'paused')
      const r = await saveRoutine(p, sent({ id: text(a, 'id'), title: text(a, 'title'), durationMin: whole(a, 'minutes', 1, 1440), days, everyNDays: whole(a, 'everyNDays', 1, 365), part: oneOf(a, 'part', DAY_PARTS) as DayPart | undefined, time: clock(a, 'time'), important: flag(a, 'important'), active: paused === undefined ? undefined : !paused }))
      const today = isoDateOf(p.now)
      return after(p, [today, addDays(today, 1)], f, { id: r.id })
    },
  },
  {
    name: 'edit_inbox',
    title: 'Edit the inbox',
    description: 'The inbox holds stray thoughts to deal with later. Adds notes to it, or lets go of ones the user no longer wants. To plan one, use add_to_plan with its inboxId.',
    inputSchema: obj({ add: { type: 'array', items: t('A thought, in a few words.'), maxItems: MAX_CHANGES }, letGo: { type: 'array', items: t('An inbox id from get_plan.'), maxItems: MAX_CHANGES } }),
    run: async (p, a, f) => {
      const strings = (key: string) => {
        const v = a[key] ?? []
        if (!Array.isArray(v) || v.length > MAX_CHANGES || !v.every((x) => typeof x === 'string' && x.trim())) throw new ToolError(`"${key}" must be a list of text.`)
        return v as string[]
      }
      const [add, letGo] = [strings('add'), strings('letGo')]
      if (add.length + letGo.length === 0) throw new ToolError('Give something to add or let go.')
      for (const words of add) await p.put('inbox', { id: newId(), text: words.trim(), createdAt: p.realNow, status: 'open' })
      for (const id of letGo) {
        const item = await p.get('inbox', id)
        if (!item) throw new ToolError(`No inbox item with the id ${id}.`)
        await p.put('inbox', { ...item, status: 'dropped' })
      }
      await save(p, f)
      return { saved: true, inbox: (await p.all('inbox')).filter((i) => i.status === 'open').map((i) => ({ id: i.id, text: i.text })) }
    },
  },
  {
    name: 'get_insights',
    title: 'See how it is going',
    readOnly: true,
    description: 'Numbers to draw insights from: what got done and when, how long things really take next to the estimate, routines, meals eaten and swapped, what has been waiting, and how full the next seven days are. "notAnswered" and things not ticked off mean only that nothing was tapped, not that it did not happen.',
    inputSchema: obj({ days: n('How many days back, 7 to 90. Leave out for 28.') }),
    run: async (p, a, f) => {
      const today = isoDateOf(p.now)
      const { data, calendar } = await dayData(p, Array.from({ length: 7 }, (_, i) => addDays(today, i)), f)
      return { ...planInsights(data, p.now, whole(a, 'days', 7, 90) ?? 28), googleCalendar: calendar }
    },
  },
]
