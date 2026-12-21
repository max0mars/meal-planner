import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Check, Play } from 'lucide-react'
import { UndoNote } from '../components/Sheet'
import { db } from '../db'
import { todayIso } from '../lib/pantry'
import { useSettings } from '../lib/useKitchenData'
import { startsInMs } from './blocks'
import { completeBlock, extendBlock, skipBlock, startBlock, type Edit } from './blockEdit'
import { applyReflow, isMovable, reflow } from './reflow'
import { useMaterialiseRoutines } from './routines'
import { resolveWorkHours } from './workHours'
import { useTransitionBuffer } from './durations'
import CountdownBar from './CountdownBar'
import { clockLabel, startsInLabel } from './format'
import StartSheet from './StartSheet'
import type { TimeBlock } from './types'
import { useTimeline } from './useTimeline'

interface Note {
  text: string
  undo: () => Promise<void>
}

/** The recent things you have started, newest first, so starting one again takes a tap. */
function useRecents(): { title: string; durationMin: number }[] {
  const recent = useLiveQuery(async () => (await db.blocks.orderBy('start').reverse().limit(40).toArray()).filter((b) => b.source === 'local' && b.kind !== 'free'), [])
  const seen = new Set<string>()
  const out: { title: string; durationMin: number }[] = []
  for (const b of recent ?? []) {
    const key = b.title.trim().toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push({ title: b.title, durationMin: b.durationMin })
    if (out.length === 4) break
  }
  return out
}

/**
 * What am I doing, and what is next? Always shows one of three things: the block you are in, with the time left as a
 * shrinking bar and in words; the next block when nothing is on; or a gentle prompt when nothing is planned at all.
 */
export default function NowNextCard() {
  useMaterialiseRoutines(todayIso())
  const timeline = useTimeline(todayIso())
  const settings = useSettings()
  const recents = useRecents()
  const buffer = useTransitionBuffer()
  const [note, setNote] = useState<Note | null>(null)
  const [starting, setStarting] = useState<{ title: string; minutes: number } | null>(null)

  if (!timeline || !settings) return null
  const { current, next, now } = timeline
  const format = settings.timeFormat

  const run = async (text: string, action: Promise<Edit | undefined>) => {
    const edit = await action
    setNote(edit ? { text, undo: edit.undo } : null)
  }
  const movable = timeline.blocks.some((b) => isMovable(b, now))
  const replan = async () => {
    const result = reflow(timeline.blocks, now, resolveWorkHours(settings.workHours), buffer)
    if (result.moves.length === 0 && result.overflow.length === 0) {
      setNote({ text: 'Everything left already fits.', undo: async () => {} })
      return
    }
    const edit = await applyReflow(result)
    const left = result.overflow.length
    setNote({ text: left > 0 ? `Re-planned the rest of today. ${left} did not fit, so ${left === 1 ? 'it was' : 'they were'} left where ${left === 1 ? 'it is' : 'they are'}.` : 'Re-planned the rest of today.', undo: edit.undo })
  }
  // a meal worked out from your meal data is finished in the kitchen, and a calendar event belongs to Google: neither is ticked off here
  const editable = (b: TimeBlock) => b.source === 'local'

  return (
    <div className="now-card-wrap">
      {note && (
        <UndoNote
          text={note.text}
          onUndo={async () => {
            await note.undo()
            setNote(null)
          }}
        />
      )}
      <section className="now-card" aria-label="Now and next">
        {current ? (
          <>
            <p className="now-card-kicker">Now</p>
            <h2 className="now-card-title">{current.title}</h2>
            <CountdownBar block={current} now={now} />
            {editable(current) ? (
              <div className="now-card-actions">
                {current.actualStart == null && (current.kind === 'task' || current.kind === 'routine') && (
                  <button type="button" className="btn-primary" onClick={() => run(`Started ${current.title}.`, startBlock(current.id))}>
                    <Play size={18} aria-hidden /> Start
                  </button>
                )}
                <button
                  type="button"
                  className={current.actualStart == null && (current.kind === 'task' || current.kind === 'routine') ? 'btn-outline' : 'btn-primary'}
                  onClick={() => run(`Marked ${current.title} done.`, completeBlock(current.id))}
                >
                  <Check size={20} aria-hidden /> Done
                </button>
                <button type="button" className="btn-outline" onClick={() => run('Added 5 minutes.', extendBlock(current.id, 5))}>
                  +5 min
                </button>
                <button type="button" className="btn-outline" onClick={() => run('Added 15 minutes.', extendBlock(current.id, 15))}>
                  +15 min
                </button>
                <button type="button" className="btn-quiet" onClick={() => run(`Skipped ${current.title}.`, skipBlock(current.id))}>
                  Skip
                </button>
              </div>
            ) : (
              current.href && (
                <div className="now-card-actions">
                  <Link to={current.href} className="btn-primary">
                    Open
                  </Link>
                </div>
              )
            )}
          </>
        ) : next ? (
          <>
            <p className="now-card-kicker">Nothing on right now</p>
            <h2 className="now-card-title">Next: {next.title}</h2>
            <p className="now-card-when">
              {startsInLabel(startsInMs(next, now))} <span className="muted">· {clockLabel(next.start, format)}</span>
            </p>
          </>
        ) : (
          <>
            <p className="now-card-kicker">Nothing planned</p>
            <h2 className="now-card-title">Free to choose</h2>
            <p className="now-card-when muted">Pick something small to start, or plan the day.</p>
          </>
        )}

        {current && next && (
          <p className="now-card-next">
            Next: <strong>{next.title}</strong>, {startsInLabel(startsInMs(next, now))} <span className="muted">· {clockLabel(next.start, format)}</span>
          </p>
        )}

        {!current && (
          <div className="now-card-actions">
            <button type="button" className={next ? 'btn-outline' : 'btn-primary'} onClick={() => setStarting({ title: '', minutes: 30 })}>
              <Play size={18} aria-hidden /> Start something
            </button>
            {!next && (
              <Link to="/plan-day" className="btn-outline">
                Plan my day
              </Link>
            )}
          </div>
        )}
        {movable && (
          <div className="now-card-actions">
            <button type="button" className="btn-quiet" onClick={replan}>
              Things changed
            </button>
          </div>
        )}
        {!current && !next && recents.length > 0 && (
          <div className="filters" role="group" aria-label="Start again">
            {recents.map((r) => (
              <button key={r.title} type="button" onClick={() => setStarting({ title: r.title, minutes: r.durationMin })}>
                {r.title}
              </button>
            ))}
          </div>
        )}
      </section>
      {timeline.stale && <p className="hint">Your calendar could not be reached, so its events may be out of date.</p>}

      {starting && (
        <StartSheet
          initialTitle={starting.title}
          initialMinutes={starting.minutes}
          onClose={() => setStarting(null)}
          onStarted={(title, edit) => setNote({ text: `Started ${title}.`, undo: edit.undo })}
        />
      )}
    </div>
  )
}
