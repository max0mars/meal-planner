import { addDays } from '../lib/expiry'
import { atTime, isoDateOf } from './blocks'

/** The default time of day at which Now offers to plan tomorrow. */
export const DEFAULT_PROMPT_TIME = '19:00'

export interface PlanPromptInput {
  now: number
  promptTime?: string
  dismissed?: string[]
  /** Dates (YYYY-MM-DD) that already have something planned. */
  planned: Set<string>
}

/**
 * Which day, if any, to offer planning for: tomorrow once it is evening, or today when today has nothing on it. A day you
 * dismissed is not offered again, and a day that already has a plan is never offered.
 */
export function planOffer(input: PlanPromptInput): { date: string; label: 'tomorrow' | 'today' } | null {
  const today = isoDateOf(input.now)
  const tomorrow = addDays(today, 1)
  const dismissed = new Set(input.dismissed ?? [])
  const evening = input.now >= atTime(today, input.promptTime ?? DEFAULT_PROMPT_TIME)
  if (evening && !input.planned.has(tomorrow) && !dismissed.has(tomorrow)) return { date: tomorrow, label: 'tomorrow' }
  if (!input.planned.has(today) && !dismissed.has(today)) return { date: today, label: 'today' }
  return null
}
