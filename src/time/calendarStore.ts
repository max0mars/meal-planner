import { useSyncExternalStore } from 'react'
import type { TimeBlock } from './types'

export interface CalendarState {
  /** Calendar events as blocks, from the last copy of Google. */
  blocks: TimeBlock[]
  /** The last attempt to reach Google failed, so these may be out of date. */
  stale: boolean
  connected: boolean
  /** When Google was last reached (ms), or 0. */
  fetchedAt: number
}

const initial: CalendarState = { blocks: [], stale: false, connected: false, fetchedAt: 0 }
let state = initial
let refresher: (() => Promise<void>) | null = null
const listeners = new Set<() => void>()

export const getCalendarState = () => state
export function setCalendarState(next: Partial<CalendarState>) {
  state = { ...state, ...next }
  listeners.forEach((l) => l())
}
export const resetCalendarState = () => setCalendarState({ ...initial })
const subscribe = (l: () => void) => {
  listeners.add(l)
  return () => void listeners.delete(l)
}

/** The calendar's blocks and whether they may be stale. Empty when no calendar is connected. */
export const useCalendar = () => useSyncExternalStore(subscribe, getCalendarState)

/** Registers what "refresh now" does while a calendar is connected. */
export const setRefresher = (fn: (() => Promise<void>) | null) => {
  refresher = fn
}
/** Asks for a refresh from Google now (when the app comes back, or the wall display wakes). Does nothing when not connected. */
export const refreshCalendar = () => refresher?.() ?? Promise.resolve()
