import { db } from '../db'
import { addDays } from '../lib/expiry'
import { newId } from '../lib/ids'
import { todayIso } from '../lib/pantry'
import type { Edit } from './blockEdit'
import { atTime, dayBounds, hhmm, isoDateOf } from './blocks'
import { weekdayOf } from './schedule'
import { addPinned, addTask } from './taskEdit'
import type { WeekTemplate } from './types'

/** Saves a week's tasks and appointments, by weekday. */
export async function saveTemplate(name: string, monday: string): Promise<Edit> {
  const end = addDays(monday, 7)
  const [tasks, blocks] = await Promise.all([db.tasks.toArray(), db.blocks.where('start').between(dayBounds(monday).start, dayBounds(end).start, true, false).toArray()])
  const common = (x: { title: string; kind: WeekTemplate['items'][number]['kind']; durationMin?: number; okAtWork?: boolean; important?: boolean; prepMin?: number }) => ({
    title: x.title, kind: x.kind, durationMin: x.durationMin, okAtWork: x.okAtWork, important: x.important, prepMin: x.prepMin,
  })
  const items: WeekTemplate['items'] = [
    ...tasks.filter((t) => t.status === 'open' && !t.routineId && (t.date ? t.date >= monday && t.date < end : t.week === monday)).map((t) => ({ ...common(t), part: t.part, day: t.date ? weekdayOf(t.date) : undefined })),
    ...blocks
      .filter((b) => b.source === 'local' && !b.routineId && !b.skipped && (b.kind === 'task' || b.kind === 'event'))
      .map((b) => ({ ...common(b), day: weekdayOf(isoDateOf(b.start)), ...(b.auto ? { part: b.part } : { time: hhmm(b.start) }) })),
  ]
  const id = newId()
  await db.weekTemplates.add({ id, name, items })
  return { id, undo: async () => void (await db.weekTemplates.delete(id)) }
}

/** Adds a saved week to another one. Days that have gone by are left out. */
export async function applyTemplate(t: WeekTemplate, monday: string): Promise<Edit> {
  const today = todayIso()
  const edits: Edit[] = []
  for (const { day, time, part, ...rest } of t.items) {
    if (day == null) {
      edits.push(await addTask({ ...rest, week: monday }))
      continue
    }
    const date = addDays(monday, (day + 6) % 7)
    if (date < today) continue
    edits.push(time ? await addPinned({ ...rest, durationMin: rest.durationMin ?? 30, start: atTime(date, time) }) : await addTask({ ...rest, date, part }))
  }
  return {
    id: t.id,
    undo: async () => {
      for (const e of edits.reverse()) await e.undo()
    },
  }
}

