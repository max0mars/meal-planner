import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it } from 'vitest'
import { db } from '../db'
import { atTime } from './blocks'
import { applyReflow, reflow } from './reflow'
import type { TimeBlock } from './types'

const D = '2026-12-26' // Saturday
const at = (hhmm: string) => atTime(D, hhmm)
const block = (id: string, hhmm: string, durationMin: number, over: Partial<TimeBlock> = {}): TimeBlock => ({ id, title: id, kind: 'task', start: at(hhmm), durationMin, source: 'local', ...over })

beforeEach(() => db.blocks.clear())

describe('things changed', () => {
  it('moves only tasks that are ahead, not started and not finished', () => {
    const blocks = [
      block('done', '09:00', 30, { done: true }),
      block('running', '10:00', 60, { actualStart: at('10:00') }),
      block('meeting', '14:00', 60, { kind: 'event' }),
      block('later', '11:30', 30),
      block('past', '08:00', 30),
    ]
    const r = reflow(blocks, at('11:00'), {}, 10)
    // 'past' started before now and was never started: it is not "ahead", so it stays where it was
    expect(r.moves.map((m) => m.id)).not.toContain('past')
    expect(r.moves.map((m) => m.id)).not.toContain('running')
    expect(r.moves.map((m) => m.id)).not.toContain('meeting')
    expect(r.moves.map((m) => m.id)).not.toContain('done')
    // 'later' (11:30) lands after the running block ends at 11:00 plus a buffer
    expect(r.moves).toEqual([{ id: 'later', start: at('11:10') }])
  })

  it('pulls tasks forward after a gap opened up, and keeps their order', () => {
    const blocks = [block('a', '15:00', 30), block('b', '16:00', 30)]
    const r = reflow(blocks, at('12:00'), {}, 10)
    expect(r.moves).toEqual([{ id: 'a', start: at('12:00') }, { id: 'b', start: at('12:40') }])
  })

  it('leaves what no longer fits where it was, and says so', () => {
    const blocks = [block('a', '21:00', 30), block('b', '21:40', 120)]
    const r = reflow(blocks, at('20:00'), {}, 10)
    expect(r.overflow.map((b) => b.id)).toEqual(['b'])
    expect(r.moves.map((m) => m.id)).not.toContain('b')
  })

  it('applies as one change and undoes as one', async () => {
    await db.blocks.bulkAdd([block('a', '15:00', 30), block('b', '16:00', 30)])
    const r = reflow(await db.blocks.toArray(), at('12:00'), {}, 10)
    const edit = await applyReflow(r)
    expect((await db.blocks.get('a'))!.start).toBe(at('12:00'))
    expect((await db.blocks.get('b'))!.start).toBe(at('12:40'))
    await edit.undo()
    expect((await db.blocks.get('a'))!.start).toBe(at('15:00'))
    expect((await db.blocks.get('b'))!.start).toBe(at('16:00'))
  })
})
