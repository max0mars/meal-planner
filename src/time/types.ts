export type BlockKind = 'event' | 'task' | 'routine' | 'meal' | 'free'
export const BLOCK_KINDS: BlockKind[] = ['event', 'task', 'routine', 'meal', 'free']

export type WorkLocation = 'office' | 'remote'

export interface TimeBlock {
  id: string
  title: string
  kind: BlockKind
  /** Epoch ms. */
  start: number
  /** The estimate, in minutes. */
  durationMin: number
  /** When you really started and finished (spec 09 learns from these). */
  actualStart?: number
  actualEnd?: number
  done?: boolean
  /** Skipped: left off the timeline without counting as done. */
  skipped?: boolean
  location?: WorkLocation
  /** `meal` blocks are derived from what you ate or plan to cook and are never stored. */
  source: 'local' | 'google' | 'meal'
  /** The Google event id (spec 07). */
  externalId?: string
  routineId?: string
  /** Minutes you need to get ready or travel first, so its warning comes that much earlier. */
  prepMin?: number
  /** An all-day event from the calendar: shown for the day, but never "now" or "next". */
  allDay?: boolean
  /** Where a derived block leads, such as the cook screen. Never stored. */
  href?: string
  /** Set by the database; sync uses it to settle conflicts. */
  updatedAt?: number
}

/** One day of work: HH:MM start and end, and where. */
export interface WorkDay {
  start: string
  end: string
  location?: WorkLocation
}

/** Work hours by weekday (0 is Sunday). A missing or null day is not a work day. */
export type WorkHours = Partial<Record<number, WorkDay | null>>

/** A stray thought, captured in a second with no category. */
export interface InboxItem {
  id: string
  text: string
  createdAt: number
  /** `open` until you place it in a day (`planned`) or let it go (`dropped`). */
  status: 'open' | 'planned' | 'dropped'
  /** Put off on purpose: kept, but not offered when you plan. */
  later?: boolean
  updatedAt?: number
}

/** Something that repeats: medication, a chore, a bill. */
export interface Routine {
  id: string
  title: string
  durationMin: number
  kind: BlockKind
  /** Days of the week it happens on (0 is Sunday). With no days and no interval, every day. */
  days?: number[]
  /** Or every this many days, counted from `anchor`. */
  everyNDays?: number
  /** The first day it counts from (YYYY-MM-DD). */
  anchor: string
  /** The time it happens (HH:MM). Missing means no set time: it is offered when you plan the day. */
  time?: string
  active: boolean
  updatedAt?: number
}
