import type { AlertSettings } from '../types'
import { endOf, MINUTE } from './blocks'
import { clockLabel } from './format'
import type { TimeBlock } from './types'

export interface Alert {
  /** Stable, so the same warning is never shown twice. */
  id: string
  blockId: string
  /** When it is due (ms). */
  at: number
  leadMin: number
  text: string
}

export const DEFAULT_ALERTS: AlertSettings = { leadMin: [10, 2], sound: true }

/** A warning stays worth showing for this long after it is due, so a slow tick or a woken screen does not lose it. */
export const GRACE_MS = 3 * MINUTE

export const alertSettings = (s?: AlertSettings): AlertSettings => ({ ...DEFAULT_ALERTS, ...s })

const minutesOfDay = (hhmm: string) => {
  const [h, m] = hhmm.split(':').map(Number)
  return h * 60 + m
}

/** Whether a moment falls between two times of day. The range may cross midnight. Equal times mean never. */
export function inQuietHours(at: number, from?: string, to?: string): boolean {
  if (!from || !to || from === to) return false
  const d = new Date(at)
  const m = d.getHours() * 60 + d.getMinutes()
  const a = minutesOfDay(from)
  const b = minutesOfDay(to)
  return a < b ? m >= a && m < b : m >= a || m < b
}

const mins = (n: number) => `${n} min`

/**
 * Every warning for the blocks, whether due or not: before each one starts (earlier by its prep time) and before it ends.
 * Done, skipped, all-day and free blocks get none.
 */
export function allAlerts(blocks: TimeBlock[], settings: AlertSettings, format: '12h' | '24h' = '12h'): Alert[] {
  const out: Alert[] = []
  const leads = [...new Set(settings.leadMin.filter((n) => n > 0))].sort((a, b) => b - a)
  for (const b of blocks) {
    if (b.done || b.skipped || b.allDay || b.kind === 'free') continue
    const prep = b.prepMin ?? 0
    for (const lead of leads) {
      const ahead = lead + prep
      out.push({ id: `${b.id}:start:${lead}`, blockId: b.id, at: b.start - ahead * MINUTE, leadMin: lead, text: prep ? `${b.title} at ${clockLabel(b.start, format)}: time to get ready` : `${b.title} starts in ${mins(lead)}` })
      // only worth saying if the block is longer than the warning
      if (b.durationMin > lead) out.push({ id: `${b.id}:end:${lead}`, blockId: b.id, at: endOf(b) - lead * MINUTE, leadMin: lead, text: `${mins(lead)} left of ${b.title}` })
    }
  }
  return out.sort((a, b) => a.at - b.at)
}

/** The warnings that are due now: their time has come, within the grace period, and not in quiet hours. */
export function dueAlerts(blocks: TimeBlock[], now: number, settings: AlertSettings, format: '12h' | '24h' = '12h'): Alert[] {
  return allAlerts(blocks, settings, format).filter((a) => a.at <= now && now - a.at < GRACE_MS && !inQuietHours(a.at, settings.quietFrom, settings.quietTo))
}
