import { addDays } from '../lib/expiry'
import { todayIso } from '../lib/pantry'

export type TimeFormat = '12h' | '24h'

const MIN = 60_000

/** "1 hr 5 min", "45 min", "1 hr". Whole minutes, rounded up so "less than a minute" never reads as 0. */
export function durationLabel(ms: number): string {
  const mins = Math.max(1, Math.ceil(Math.abs(ms) / MIN))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  return h === 0 ? `${m} min` : m === 0 ? `${h} hr` : `${h} hr ${m} min`
}

/** What is left of a block: "12 min left", and once past its end, a calm "running over, 5 min". */
export function minutesLabel(remainingMs: number): string {
  if (remainingMs < 0) return `Running over, ${durationLabel(remainingMs)}`
  if (remainingMs < MIN) return 'Less than a minute left'
  return `${durationLabel(remainingMs)} left`
}

/** "starts in 20 min", or "starting now" when it is about to begin. */
export function startsInLabel(startsInMs: number): string {
  if (startsInMs < MIN) return 'starting now'
  return `starts in ${durationLabel(startsInMs)}`
}

/** A clock time as the setting wants it: "6:30 PM" or "18:30". */
export function clockLabel(ms: number, format: TimeFormat = '12h'): string {
  const d = new Date(ms)
  const h = d.getHours()
  const mm = String(d.getMinutes()).padStart(2, '0')
  if (format === '24h') return `${String(h).padStart(2, '0')}:${mm}`
  return `${h % 12 === 0 ? 12 : h % 12}:${mm} ${h < 12 ? 'AM' : 'PM'}`
}

/** "Today", "Tomorrow", or the weekday. */
export const dayName = (date: string, today = todayIso()) =>
  date === today ? 'Today' : date === addDays(today, 1) ? 'Tomorrow' : new Date(`${date}T12:00:00`).toLocaleDateString(undefined, { weekday: 'long' })
