export type BlockKind = 'event' | 'task' | 'routine' | 'meal' | 'free'
export const BLOCK_KINDS: BlockKind[] = ['event', 'task', 'routine', 'meal', 'free']

/** A part of the day. You pick the part; the time inside it is worked out. */
export type DayPart = 'morning' | 'afternoon' | 'evening' | 'night'
export const DAY_PARTS: DayPart[] = ['morning', 'afternoon', 'evening', 'night']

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
  /** `meal` blocks are derived from what you ate or plan to cook and are never stored. `work` is the day's work hours, also derived. */
  source: 'local' | 'google' | 'meal' | 'work'
  /** The Google event id (spec 07). */
  externalId?: string
  routineId?: string
  /** Minutes you need to get ready or travel first, so its warning comes that much earlier. */
  prepMin?: number
  /** An all-day event from the calendar: shown for the day, but never "now" or "next". */
  allDay?: boolean
  /** Where a derived block leads, such as the cook screen. Never stored. */
  href?: string
  /** The part of the day it was put in, when it was. */
  part?: DayPart
  /** May be placed inside work hours. */
  okAtWork?: boolean
  /** "Don't let me forget": gets the full reminders. */
  important?: boolean
  /** Its time was worked out, not chosen, so it is never sent to the calendar. Kept once it is started or finished. */
  auto?: boolean
  /** Not a stored block: a loose task (or a cook) given a time for now. Never stored. */
  loose?: boolean
  /** Loose only: its own part of the day was full or over, so it went later. Never stored. */
  spilled?: boolean
  /** The planned meal this stands for (`date:slot`). Never stored. */
  mealKey?: string
  /** The batch cook this stands for. Never stored. */
  batchId?: string
  /** Set by the database; sync uses it to settle conflicts. */
  updatedAt?: number
}

/** Something to do with no clock time. Its time is worked out each time the day is shown (see schedule.ts). */
export interface LooseTask {
  id: string
  title: string
  kind: BlockKind
  /** The day it is for. Missing means "this week". */
  date?: string
  /** The Monday of the week it is for, when it has no day. */
  week?: string
  /** Missing means any time of day. */
  part?: DayPart
  /** Missing means what it usually takes, or 30 minutes. */
  durationMin?: number
  okAtWork?: boolean
  important?: boolean
  prepMin?: number
  routineId?: string
  inboxId?: string
  status: 'open' | 'dropped'
  /** Its place in line: lower goes first. */
  order: number
  updatedAt?: number
}

/** A reminder you tapped away. It syncs, so it goes from every screen. */
export interface Ack {
  id: string
  at: number
  updatedAt?: number
}

/** A week of tasks saved to use again. Days are 0 (Sunday) to 6. */
export interface WeekTemplate {
  id: string
  name: string
  items: { day?: number; part?: DayPart; time?: string; title: string; kind: BlockKind; durationMin?: number; okAtWork?: boolean; important?: boolean; prepMin?: number }[]
  updatedAt?: number
}

/** When each part of the day begins (HH:MM), and when the day ends. */
export interface DayHours {
  morning: string
  afternoon: string
  evening: string
  night: string
  end: string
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
  /** The time it happens (HH:MM). */
  time?: string
  /** Or the part of the day, and its time is worked out. With neither, it is offered when you add something. */
  part?: DayPart
  important?: boolean
  active: boolean
  updatedAt?: number
}
