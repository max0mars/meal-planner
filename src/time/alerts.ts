import type { ResolvedSettings } from '../db'
import { addDays } from '../lib/expiry'
import type { AlertSettings, MealSlot } from '../types'
import { SLOT_LABEL } from '../lib/usualWeek'
import { MINUTE, atTime, endOf, isoDateOf } from './blocks'
import type { Day } from './buildDay'
import { clockLabel } from './format'
import { DEFAULT_DAY_HOURS, weekStart, weekdayOf } from './schedule'
import type { TimeBlock } from './types'

export interface Alert {
  /** Stable, so the same reminder is never brought up again once it is tapped away, on any screen. */
  id: string
  blockId?: string
  /** When it is due (ms), and when it stops being worth saying. */
  at: number
  until: number
  text: string
  /** `full` is hard to miss: chime, voice, and again until tapped. `soft` is one chime. */
  level: 'full' | 'soft'
  kind: 'start' | 'end' | 'idle' | 'night' | 'week'
}

export const DEFAULT_ALERTS: AlertSettings = { leadMin: [10, 2], sound: true, voice: true, repeatMin: 3, quietFrom: '23:00', quietTo: '07:00', dimFrom: '23:00', dimTo: '07:00' }
/** A soft reminder goes by itself after this long. */
export const SOFT_MS = 3 * MINUTE
export const DEFAULT_IDLE_MIN = 45
export const DEFAULT_NIGHT_TIME = '21:00'
export const DEFAULT_WEEK_PROMPT = { day: 0, time: '18:00' }
/** A meal is asked about for this long. */
const MEAL_MS = 90 * MINUTE

export const alertSettings = (s?: AlertSettings): AlertSettings => ({ ...DEFAULT_ALERTS, ...s })

const minutesOfDay = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** Whether a moment falls between two times of day. The range may cross midnight. Equal or empty times mean never. */
export function inQuietHours(at: number, from?: string, to?: string): boolean {
  if (!from || !to || from === to) return false
  const d = new Date(at)
  const m = d.getHours() * 60 + d.getMinutes()
  const a = minutesOfDay(from)
  const b = minutesOfDay(to)
  return a < b ? m >= a && m < b : m >= a || m < b
}

export const isImportant = (b: TimeBlock) => !!b.important || b.kind === 'event' || b.kind === 'meal'

/** Every reminder for the blocks, whether due or not. Each one for a start lasts until the next takes over. */
export function blockAlerts(blocks: TimeBlock[], settings: AlertSettings, format: '12h' | '24h' = '12h'): Alert[] {
  const out: Alert[] = []
  const leads = [...new Set(settings.leadMin.filter((n) => n > 0))].sort((a, b) => b - a)
  for (const b of blocks) {
    if (b.done || b.skipped || b.allDay || (b.kind === 'free' && b.actualStart == null)) continue
    const level = isImportant(b) ? 'full' : 'soft'
    const slot = b.mealKey ? SLOT_LABEL[b.mealKey.split(':')[1] as MealSlot] : undefined
    const name = slot ? `${slot}: ${b.title}` : b.title
    const start = { blockId: b.id, level, kind: 'start' } as const

    if (b.loose) {
      // its time can still move, so it only speaks up when its turn comes, once
      out.push({ ...start, id: `${b.id}:now`, at: b.start, until: b.start + 15 * MINUTE, text: `Time for ${name}` })
    } else if (b.actualStart == null) {
      const prep = b.prepMin ?? 0
      const ready = b.start - prep * MINUTE
      const leave = b.source === 'work' && prep > 0
      const steps = leads.map((n) => ({
        id: `${b.id}:start:${n}:${b.start}`,
        at: ready - n * MINUTE,
        text: leave ? `Leave for work in ${n} min` : prep ? `Get ready in ${n} min for ${name}, at ${clockLabel(b.start, format)}` : slot ? `${slot} in ${n} min: ${b.title}` : `${name} starts in ${n} min`,
      }))
      if (prep) steps.push({ id: `${b.id}:ready:${b.start}`, at: ready, text: leave ? 'Time to leave for work' : `Time to get ready for ${name}, at ${clockLabel(b.start, format)}` })
      if (!leave) steps.push({ id: `${b.id}:now:${b.start}`, at: b.start, text: slot ? `Time to eat. ${name}` : `Time for ${name}` })
      steps.forEach((s, i) => {
        const last = i === steps.length - 1
        const end = slot ? b.start + MEAL_MS : leave ? b.start : Math.min(endOf(b), b.start + 30 * MINUTE)
        out.push({ ...start, ...s, until: last ? end : steps[i + 1].at })
      })
    }
    // how long is left matters for what you are in the middle of, and for things that end at a set time
    if (b.mealKey || b.loose || (b.actualStart == null && b.kind !== 'event')) continue
    const end = endOf(b)
    for (const n of leads) {
      if (b.durationMin > n) out.push({ blockId: b.id, level: 'soft', kind: 'end', id: `${b.id}:end:${n}:${end}`, at: end - n * MINUTE, until: end - n * MINUTE + SOFT_MS, text: `${n} min left of ${b.title}` })
    }
    if (b.actualStart != null) out.push({ blockId: b.id, level: 'soft', kind: 'end', id: `${b.id}:end:0:${end}`, at: end, until: end + SOFT_MS, text: `That is the time for ${b.title}` })
  }
  return out.sort((a, b) => a.at - b.at)
}

/** Since when nothing has been going on, or null when something is (or the day has not begun). */
export function idleSince(day: Day, settings: ResolvedSettings, acks: Map<string, number>, now: number): number | null {
  const hours = settings.dayHours ?? DEFAULT_DAY_HOURS
  const begin = atTime(day.date, hours.morning)
  if (now < begin || now >= atTime(day.date, hours.end)) return null
  const c = day.current
  if (c && (c.actualStart != null || c.kind === 'event' || c.kind === 'meal') && !c.loose) return null
  let last = begin
  for (const b of day.blocks) {
    if (b.loose || b.skipped || b.allDay) continue
    const end = b.done ? (b.actualEnd ?? endOf(b)) : b.actualStart != null || b.kind === 'event' ? endOf(b) : 0
    last = Math.max(last, Math.min(end, now)) // a meal just eaten is still going on
  }
  for (const [id, at] of acks) if (id.startsWith('idle:') && at <= now) last = Math.max(last, at)
  return last
}

/** The reminders that are not about one thing: losing track of time, tomorrow, and next week. */
export function dayAlerts(day: Day, settings: ResolvedSettings, acks: Map<string, number>, now: number): Alert[] {
  const out: Alert[] = []
  const today = day.date
  const end = atTime(addDays(today, 1), '00:00')
  const idleMin = settings.idleCheckMin ?? DEFAULT_IDLE_MIN
  const since = idleMin > 0 ? idleSince(day, settings, acks, now) : null
  if (since != null) out.push({ id: `idle:${since}`, at: since + idleMin * MINUTE, until: end, text: 'What are you doing now?', level: 'soft', kind: 'idle' })
  if (settings.checkedDay !== today) out.push({ id: `night:${today}`, at: atTime(today, settings.planPromptTime ?? DEFAULT_NIGHT_TIME), until: end, text: 'Quick look at tomorrow?', level: 'soft', kind: 'night' })
  const week = settings.weekPrompt ?? DEFAULT_WEEK_PROMPT
  const next = addDays(weekStart(today), 7)
  if (weekdayOf(today) === week.day && (settings.plannedWeek ?? '') < next) out.push({ id: `week:${next}`, at: atTime(today, week.time), until: end, text: 'Plan the week ahead?', level: 'soft', kind: 'week' })
  return out
}

/** What is due now and not tapped away, the most important first. Nothing speaks in quiet hours. */
export function dueAlerts(alerts: Alert[], now: number, settings: AlertSettings, acks: Map<string, number> = new Map()): Alert[] {
  if (inQuietHours(now, settings.quietFrom, settings.quietTo)) return []
  return alerts.filter((a) => a.at <= now && now < a.until && !acks.has(a.id)).sort((a, b) => (a.level === b.level ? b.at - a.at : a.level === 'full' ? -1 : 1))
}

export const allAlerts = (day: Day, settings: ResolvedSettings, acks: Map<string, number>, now: number): Alert[] => [
  ...blockAlerts(day.blocks, alertSettings(settings.alerts), settings.timeFormat),
  ...(day.date === isoDateOf(now) ? dayAlerts(day, settings, acks, now) : []),
]
