// Changes to the plan, by the same rules as the app (src/time/taskEdit.ts): a loose task has a day and maybe a part of it,
// and becomes a block once it has a real time.
import { newId } from '../../src/lib/ids'
import { isWeekly, mealId, usualId, weeklyBatchRows } from '../../src/lib/usualWeek'
import { MINUTE, atTime, hhmm, isoDateOf } from '../../src/time/blocks'
import { taskMinutes } from '../../src/time/buildDay'
import { CalendarClient, blockToEvent, isSyncable } from '../../src/time/googleEvents'
import { routineBlock, routineBlockId } from '../../src/time/routines'
import { weekStart, weekdayOf } from '../../src/time/schedule'
import type { DayPart, LooseTask, Routine, TimeBlock } from '../../src/time/types'
import type { MealChoice, MealSlot } from '../../src/types'
import type { FetchFn, Planner } from './cloud'
import { ToolError } from './errors'
import { readSettings } from './view'

export interface Extras {
  title?: string
  minutes?: number
  important?: boolean
  okAtWork?: boolean
  prepMin?: number
}
export interface Placement {
  date?: string
  part?: DayPart
  time?: string
  /** Any day of the week it should happen in, with no day chosen. */
  weekOf?: string
}
export interface NewItem extends Extras, Placement {
  title: string
  appointment?: boolean
  inboxId?: string
  routineId?: string
}
export interface ItemChange extends Extras, Placement {
  id: string
  action?: 'done' | 'not_done' | 'start' | 'drop' | 'restore'
}

const history = async (p: Planner) => [...(await p.all('blocks'))].sort((a, b) => b.start - a.start).slice(0, 500)
const today = (p: Planner) => isoDateOf(p.now)
const extras = (e: Extras) => ({
  ...(e.title !== undefined ? { title: e.title } : {}),
  ...(e.minutes !== undefined ? { durationMin: e.minutes } : {}),
  ...(e.important !== undefined ? { important: e.important || undefined } : {}),
  ...(e.okAtWork !== undefined ? { okAtWork: e.okAtWork || undefined } : {}),
  ...(e.prepMin !== undefined ? { prepMin: e.prepMin || undefined } : {}),
})
const notPast = (p: Planner, date: string) => {
  if (date < today(p)) throw new ToolError(`${date} has gone by. Today is ${today(p)}.`)
}

/** Adds one thing. Returns the day it is on, if it has one. */
export async function addItem(p: Planner, i: NewItem, order: number): Promise<{ id: string; date?: string }> {
  if (i.date) notPast(p, i.date)
  if (i.weekOf && weekStart(i.weekOf) < weekStart(today(p))) throw new ToolError(`The week of ${i.weekOf} has gone by.`)
  if (!i.date && !i.weekOf) throw new ToolError(`"${i.title}" needs a date, or weekOf when any day that week will do.`)
  if (i.time && !i.date) throw new ToolError(`"${i.title}" has a time, so it needs a date.`)
  if (i.appointment && !i.time) throw new ToolError(`"${i.title}" is an appointment, so it needs a time.`)
  const kind = i.appointment ? ('event' as const) : ('task' as const)
  const id = i.routineId && i.date ? routineBlockId(i.routineId, i.date) : newId()
  const base = { id, kind, title: i.title, routineId: i.routineId, ...extras(i) }
  if (i.date && i.time) {
    const durationMin = taskMinutes({ title: i.title, durationMin: i.minutes, routineId: i.routineId }, await history(p))
    await p.put('blocks', { ...base, start: atTime(i.date, i.time), durationMin, source: 'local', part: i.part } as TimeBlock)
  } else await p.put('tasks', { ...base, ...(i.date ? { date: i.date, part: i.part } : { week: weekStart(i.weekOf!) }), inboxId: i.inboxId, status: 'open', order } as LooseTask)
  if (i.inboxId) {
    const note = await p.get('inbox', i.inboxId)
    if (!note) throw new ToolError(`No inbox item with the id ${i.inboxId}.`)
    await p.put('inbox', { ...note, status: 'planned', later: false })
  }
  return { id, date: i.date }
}

type Found = { block?: TimeBlock; task?: LooseTask; date?: string }

/** The stored thing behind an id. A routine is only stored once something happens to it, so its day's copy is made here. */
async function find(p: Planner, id: string): Promise<Found> {
  const block = await p.get('blocks', id)
  if (block) return { block, date: isoDateOf(block.start) }
  const task = await p.get('tasks', id)
  if (task) return { task, date: task.date }
  const m = /^routine:(.+):(\d{4}-\d{2}-\d{2})$/.exec(id)
  const r = m && (await p.get('routines', m[1]))
  if (r) {
    if (r.time) return { block: routineBlock(r, m[2]), date: m[2] }
    return { date: m[2], task: { id, title: r.title, kind: r.kind, date: m[2], part: r.part, durationMin: r.durationMin, important: r.important, routineId: r.id, status: 'open', order: 0 } }
  }
  if (id.startsWith('gcal:')) throw new ToolError('That comes from Google Calendar, so it has to be changed there.')
  if (/^\d{4}-\d{2}-\d{2}:/.test(id)) throw new ToolError('That is a meal. Use set_meals to change it.')
  throw new ToolError(`Nothing in the plan has the id ${id}. Look at the plan again: ids are in get_plan.`)
}

async function changeCook(p: Planner, c: ItemChange): Promise<string[]> {
  const b = await p.get('batches', c.id.slice('meal:batch:'.length))
  if (!b || b.status === 'cooked') throw new ToolError('That cook is not planned any more.')
  if (c.time || c.weekOf || c.action === 'done' || c.action === 'start' || c.minutes || c.title) throw new ToolError('A batch cook can be moved to another date or part of the day, or dropped. Starting and finishing it is done in the app.')
  if (c.date) notPast(p, c.date)
  await p.put('batches', { ...b, plannedFor: c.date ?? b.plannedFor, part: c.part ?? b.part, status: c.action === 'drop' ? 'dropped' : 'planned' })
  return [b.plannedFor, c.date].filter((d): d is string => !!d)
}

/** Changes one thing: what it is, where it goes, or that it is done. Returns the days it touches. */
export async function changeItem(p: Planner, c: ItemChange): Promise<string[]> {
  if (c.id.startsWith('meal:batch:')) return changeCook(p, c)
  const found = await find(p, c.id)
  let { block, task } = found
  const now = p.now
  const moving = c.date || c.part || c.time || c.weekOf
  if (moving && c.action) throw new ToolError('Move it or mark it, one at a time.')
  if (block) block = { ...block, ...extras(c) }
  if (task) task = { ...task, ...extras(c) }
  const title = (block ?? task)!.title

  if (moving) {
    if (block?.done) throw new ToolError(`"${title}" is already done.`)
    if (c.date) notPast(p, c.date)
    const date = c.date ?? found.date ?? today(p)
    const keepsTime = block && block.kind === 'event' && !c.part && !c.weekOf
    const time = c.time ?? (keepsTime ? hhmm(block!.start) : undefined)
    if (time) {
      const minutes = block?.durationMin ?? taskMinutes(task!, await history(p))
      const { id, kind, routineId, okAtWork, important, prepMin, part } = (block ?? task)!
      block = { ...(block ?? {}), id, title, kind, routineId, okAtWork, important, prepMin, part: c.part ?? part, durationMin: minutes, source: 'local', start: atTime(date, time), auto: undefined, actualStart: undefined, skipped: undefined } as TimeBlock
      task = undefined
    } else {
      const from = block ?? task!
      if (c.weekOf && weekStart(c.weekOf) < weekStart(today(p))) throw new ToolError(`The week of ${c.weekOf} has gone by.`)
      task = {
        ...(task ?? {}), id: from.id, title, kind: from.kind, durationMin: from.durationMin, okAtWork: from.okAtWork, important: from.important, prepMin: from.prepMin, routineId: from.routineId,
        status: 'open', order: task?.order ?? now, ...(c.weekOf ? { week: weekStart(c.weekOf), date: undefined, part: undefined } : { date, week: undefined, part: c.part ?? from.part }),
      }
      block = undefined
    }
  } else if (c.action === 'done' || c.action === 'start') {
    if (task) {
      const durationMin = taskMinutes(task, await history(p))
      const { id, kind, routineId, okAtWork, important, prepMin, part } = task
      block = { id, title, kind, routineId, okAtWork, important, prepMin, part, durationMin, source: 'local', auto: true, start: c.action === 'start' ? now : now - durationMin * MINUTE }
      task = undefined
    }
    block = c.action === 'start' ? { ...block!, actualStart: now } : { ...block!, done: true, skipped: false, actualEnd: now }
  } else if (c.action === 'not_done') {
    if (!block) throw new ToolError(`"${title}" is not marked done.`)
    block = { ...block, done: undefined, actualEnd: undefined }
  } else if (c.action === 'drop') {
    // kept out of sight rather than removed, so it can be restored
    if (task) task = { ...task, status: 'dropped' }
    else block = { ...block!, skipped: true, done: false }
  } else if (c.action === 'restore') {
    if (task) task = { ...task, status: 'open' }
    else block = { ...block!, skipped: undefined }
  } else if (Object.keys(extras(c)).length === 0) throw new ToolError(`Nothing to change on "${title}".`)

  if (block) {
    await p.put('blocks', block)
    await p.delete('tasks', c.id)
  } else {
    await p.put('tasks', task!)
    await p.delete('blocks', c.id)
  }
  return [found.date, block ? isoDateOf(block.start) : task!.date].filter((d): d is string => !!d)
}

export interface MealChange {
  date: string
  slot: MealSlot
  choice?: MealChoice
  action?: 'skip' | 'usual'
  everyWeek?: boolean
  backups?: MealChoice[]
}

export async function changeMeal(p: Planner, m: MealChange): Promise<void> {
  const id = mealId(m.date, m.slot)
  const plan = await p.get('mealPlans', id)
  if (!m.everyWeek) notPast(p, m.date)
  if (plan?.status === 'eaten' && !m.everyWeek) throw new ToolError(`${m.slot} on ${m.date} was already eaten.`)
  if (m.everyWeek) {
    if (!m.choice) throw new ToolError('Changing a meal every week needs a choice.')
    const key = usualId(weekdayOf(m.date), m.slot)
    const usual = await p.get('usualMeals', key)
    await p.put('usualMeals', { backups: [], ...usual, id: key, choice: m.choice, ...(m.backups ? { backups: m.backups.slice(0, 2) } : {}) })
    if (plan && plan.status !== 'eaten') await p.put('mealPlans', { ...plan, choice: undefined, status: undefined })
    const settings = await p.get('settings', 'settings')
    const slots = settings?.planSlots ?? ['lunch', 'dinner']
    if (settings && !slots.includes(m.slot)) await p.put('settings', { ...settings, planSlots: [...slots, m.slot] })
    return
  }
  if (m.action === 'usual') await p.delete('mealPlans', id)
  else if (m.action === 'skip') await p.put('mealPlans', { ...plan, id, date: m.date, slot: m.slot, status: 'skipped' })
  else if (m.choice) await p.put('mealPlans', { ...plan, id, date: m.date, slot: m.slot, choice: m.choice, status: undefined, snoozedUntil: undefined })
  else throw new ToolError('Say what the meal is, or use the action skip or usual.')
}

/** Keeps the weekly cook's size in step with the meals that eat from it. With `reset`, the cooks ahead are made again. */
export async function refreshCook(p: Planner, reset = false): Promise<void> {
  const settings = await readSettings(p)
  if (reset) for (const b of await p.all('batches')) if (isWeekly(b.id) && b.status === 'planned') await p.delete('batches', b.id)
  const rows = weeklyBatchRows(today(p), { usual: await p.all('usualMeals'), plans: await p.all('mealPlans'), weekly: settings.weeklyBatch, mealTimes: settings.mealTimes, dayHours: settings.dayHours }, await p.all('batches'))
  for (const r of rows) await p.put('batches', r)
}

export async function saveRoutine(p: Planner, r: Partial<Routine> & { id?: string }): Promise<Routine> {
  const before = r.id ? await p.get('routines', r.id) : undefined
  if (r.id && !before) throw new ToolError(`No routine with the id ${r.id}.`)
  const row = { durationMin: 15, kind: 'routine' as const, anchor: today(p), active: true, ...before, ...r, id: before?.id ?? newId() } as Routine
  if (!row.title) throw new ToolError('A routine needs a title.')
  if (r.time) row.part = undefined
  else if (r.part) row.time = undefined
  if (r.days) row.everyNDays = undefined
  else if (r.everyNDays) row.days = undefined
  await p.put('routines', row)
  return row
}

/**
 * Saves, and tells Google Calendar about things with a set time, as the app does. Returns a note when the calendar could not be
 * told: the plan itself is saved either way.
 */
export async function save(p: Planner, fetchFn: FetchFn): Promise<string | undefined> {
  const settings = await readSettings(p)
  const client = settings.calendar && new CalendarClient(settings.calendar, fetchFn as typeof fetch)
  const changes = client ? p.blockChanges() : []
  await p.save()
  if (!client) return undefined
  let failed = false
  for (const { before, after } of changes) {
    const linked = before?.externalId
    const wanted = after && isSyncable(after) && !after.skipped
    try {
      if (linked && !wanted) {
        await client.remove(linked)
        const row = after && (await p.get('blocks', after.id))
        if (row) await p.put('blocks', { ...row, externalId: undefined })
      } else if (wanted) {
        const { summary, start, end } = blockToEvent(after, p.tz)
        if (linked) await client.patch(linked, { summary, start, end })
        else {
          const externalId = await client.create(blockToEvent(after, p.tz))
          await p.put('blocks', { ...(await p.get('blocks', after.id))!, externalId })
        }
      }
    } catch {
      failed = true
    }
  }
  await p.save()
  return failed ? 'Saved in the planner, but Google Calendar could not be updated.' : undefined
}
