import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { planInbox } from './inbox'
import { isPlaced, routineBlockId, routinesDueOn } from './routines'
import type { BlockKind, TimeBlock } from './types'

export interface Flexible {
  title: string
  durationMin: number
  kind: BlockKind
  routineId?: string
  inboxId?: string
}

/** A list of things the plan can offer to add: what you did lately, and later your inbox. */
export interface PlanSource {
  id: string
  label: string
  items: (Flexible & { key: string })[]
}

export const normalTitle = (title: string) => title.trim().toLowerCase().replace(/\s+/g, ' ')

/** What a task took last time you planned it, or null when you never have. */
export function lastDuration(title: string, blocks: Pick<TimeBlock, 'title' | 'start' | 'durationMin' | 'source'>[]): number | null {
  const key = normalTitle(title)
  const last = blocks.filter((b) => b.source === 'local' && normalTitle(b.title) === key).sort((a, b) => b.start - a.start)[0]
  return last?.durationMin ?? null
}

/** The plan's sources of things to add for a date: your inbox, routines with no set time, and what you did lately. Null until loaded. */
export function usePlanSources(date: string): PlanSource[] | null {
  const recent = useLiveQuery(() => db.blocks.orderBy('start').reverse().limit(200).toArray(), [])
  const inbox = useLiveQuery(() => db.inbox.where('status').equals('open').toArray(), [])
  const routines = useLiveQuery(() => db.routines.toArray(), [])
  if (!recent || !inbox || !routines) return null

  const seen = new Set<string>()
  const lately: PlanSource['items'] = []
  for (const b of recent) {
    const key = normalTitle(b.title)
    if (b.source !== 'local' || b.kind !== 'task' || b.routineId || seen.has(key)) continue
    seen.add(key)
    lately.push({ key, title: b.title, durationMin: b.durationMin, kind: 'task' })
    if (lately.length === 8) break
  }
  const have = new Set(recent.map((b) => b.id))
  const dueRoutines = routinesDueOn(date, routines)
    .filter((r) => !isPlaced(r) && !have.has(routineBlockId(r.id, date)))
    .map((r) => ({ key: `routine:${r.id}`, title: r.title, durationMin: r.durationMin, kind: r.kind, routineId: r.id }))
  const fromInbox = planInbox(inbox).map((i) => ({ key: `inbox:${i.id}`, title: i.text, durationMin: 30, kind: 'task' as const, inboxId: i.id }))

  return [
    { id: 'routines', label: 'Routines for the day', items: dueRoutines },
    { id: 'inbox', label: 'From your inbox', items: fromInbox },
    { id: 'recent', label: 'Things you have done lately', items: lately },
  ].filter((s) => s.items.length > 0)
}
