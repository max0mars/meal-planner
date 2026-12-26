import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Play } from 'lucide-react'
import Sheet from '../components/Sheet'
import TimeStepper from '../components/TimeStepper'
import { db } from '../db'
import { addDays } from '../lib/expiry'
import { dropBatch, moveBatch } from '../lib/kitchenEdit'
import { todayIso } from '../lib/pantry'
import { useSettings } from '../lib/useKitchenData'
import { DayChips } from './AddSheet'
import type { Edit } from './blockEdit'
import { atTime, endOf, hhmm, isoDateOf } from './blocks'
import { clockLabel, durationLabel } from './format'
import { DEFAULT_DAY_HOURS, PART_LABEL, partOf, weekStart } from './schedule'
import { batchEdit, dropItem, editItem, finishItem, moveItem, pinItem, startItem, unpinItem } from './taskEdit'
import { DAY_PARTS, type TimeBlock } from './types'

export type Run = (text: string, action: Promise<Edit | undefined>) => void

const LENGTHS = [15, 30, 45, 60, 90, 120]
/** Everything you can do with one thing on the day. The common actions come first; the exact ones are further down. */
export default function ItemSheet({ block: b, unscheduled = false, dates, onClose, run }: { block: TimeBlock; /** From "sometime this week": it has no day yet. */ unscheduled?: boolean; dates?: string[]; onClose: () => void; run: Run }) {
  const id = useId()
  const settings = useSettings()
  const today = todayIso()
  const day = isoDateOf(b.start)
  const [title, setTitle] = useState(b.title)
  const [time, setTime] = useState(hhmm(b.start))
  if (!settings) return null
  const fmt = settings.timeFormat
  const hours = settings.dayHours ?? DEFAULT_DAY_HOURS
  const days = dates ?? Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const act = (text: string, action: Promise<Edit | undefined>) => {
    run(text, action)
    onClose()
  }

  if (b.source === 'work' || b.source === 'google') {
    const setPlace = (location: 'office' | 'remote') => db.settings.update('settings', { workLocations: { ...settings.workLocations, [day]: location } })
    return (
      <Sheet title={b.title} onClose={onClose}>
        <p className="lede">{b.allDay ? 'All day' : `${clockLabel(b.start, fmt)} to ${clockLabel(endOf(b), fmt)}`}</p>
        {b.source === 'work' ? (
          <div className="field">
            <span className="legend">Where are you working?</span>
            <div className="filters" role="group" aria-label="Where are you working">
              {(['office', 'remote'] as const).map((l) => (
                <button key={l} type="button" className={(settings.workLocations?.[day] ?? b.location) === l ? 'on' : ''} aria-pressed={(settings.workLocations?.[day] ?? b.location) === l} onClick={() => setPlace(l)}>
                  {l === 'office' ? 'Office' : 'Remote'}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="hint">This is from Google Calendar. Change it there.</p>
        )}
      </Sheet>
    )
  }

  if (b.batchId) {
    const batchId = b.batchId
    return (
      <Sheet title={b.title} onClose={onClose}>
        <p className="lede">
          Around {clockLabel(b.start, fmt)}, about {durationLabel(b.durationMin * 60_000)}
        </p>
        <div className="big-actions">
          <Link to={b.href!} className="btn-primary">
            <Play size={20} aria-hidden /> Start cooking
          </Link>
          <button type="button" className="btn-outline" onClick={() => act('Moved to tomorrow.', batchEdit(batchId, () => moveBatch(batchId, addDays(today, 1))))}>
            Tomorrow
          </button>
          <button type="button" className="btn-outline" onClick={() => act('Skipped. Those meals use their backups.', batchEdit(batchId, () => dropBatch(batchId)))}>
            Not this time
          </button>
        </div>
        <div className="field">
          <span className="legend">Another day</span>
          <DayChips dates={days} value={day} onChange={(d) => d && act('Moved.', batchEdit(batchId, () => moveBatch(batchId, d)))} />
        </div>
        <div className="field">
          <span className="legend">Part of the day</span>
          <div className="filters" role="group" aria-label="Part of the day">
            {DAY_PARTS.map((p) => (
              <button key={p} type="button" className={b.part === p ? 'on' : ''} aria-pressed={b.part === p} onClick={() => act(`Moved to the ${p}.`, batchEdit(batchId, () => moveBatch(batchId, day, p)))}>
                {PART_LABEL[p]}
              </button>
            ))}
          </div>
        </div>
      </Sheet>
    )
  }

  const pinned = !b.loose && !b.auto && !b.done
  const part = b.part ?? (pinned ? undefined : partOf(b.start, hours))
  return (
    <Sheet title={b.title} onClose={onClose}>
      {!unscheduled && (
        <p className="lede">
          {pinned || b.done ? '' : 'Around '}
          {clockLabel(b.start, fmt)}, {pinned || b.done ? '' : 'about '}
          {durationLabel(b.durationMin * 60_000)}
        </p>
      )}
      {b.done ? (
        <div className="big-actions">
          <button type="button" className="btn-outline" onClick={() => act('Not done after all.', notDone(b))}>
            Not done after all
          </button>
        </div>
      ) : (
        <>
          <div className="big-actions">
            {b.actualStart == null && day <= today && (
              <button type="button" className="btn-primary" onClick={() => act(`Started ${b.title}.`, startItem(b))}>
                <Play size={20} aria-hidden /> Start
              </button>
            )}
            {day <= today && (
              <button type="button" className="btn-outline" onClick={() => act(`${b.title} is done.`, finishItem(b))}>
                <Check size={20} aria-hidden /> Done
              </button>
            )}
            <button type="button" className="btn-outline" onClick={() => act(b.routineId ? 'Skipped for the day.' : 'Let go.', dropItem(b))}>
              {b.routineId ? 'Skip it today' : 'Drop it'}
            </button>
          </div>
          {!b.routineId && (
            <div className="field">
              <span className="legend">Move to</span>
              <DayChips dates={days} value={unscheduled ? null : day} week={weekStart(days[0])} onChange={(d) => act('Moved.', moveItem(b, d ? { date: d } : { week: weekStart(days[0]) }))} />
            </div>
          )}
          {!unscheduled && (
            <>
              <div className="field">
                <span className="legend">Part of the day</span>
                <div className="filters" role="group" aria-label="Part of the day">
                  {DAY_PARTS.map((p) => (
                    <button key={p} type="button" className={part === p ? 'on' : ''} aria-pressed={part === p} onClick={() => act(`Moved to the ${p}.`, moveItem(b, { date: day, part: p }))}>
                      {PART_LABEL[p]}
                    </button>
                  ))}
                </div>
              </div>
              <div className="field">
                <span className="legend">Exact time</span>
                <TimeStepper label="Time" value={time} onChange={setTime} format={fmt} />
                <div className="eat-actions">
                  <button type="button" className="btn-outline" disabled={pinned && time === hhmm(b.start)} onClick={() => act(`Set for ${clockLabel(atTime(day, time), fmt)}.`, pinItem(b, atTime(day, time)))}>
                    Set this time
                  </button>
                  {pinned && b.actualStart == null && (
                    <button type="button" className="btn-quiet" onClick={() => act('The app will find it a time.', unpinItem(b, hours))}>
                      Let the app choose
                    </button>
                  )}
                </div>
              </div>
            </>
          )}
          <div className="field">
            <span className="legend">How long?</span>
            <div className="filters" role="group" aria-label="How long">
              {[...new Set([...LENGTHS, b.durationMin])].sort((x, y) => x - y).map((m) => (
                <button key={m} type="button" className={m === b.durationMin ? 'on' : ''} aria-pressed={m === b.durationMin} onClick={() => act(`Now ${m} min.`, editItem(b, { durationMin: m }))}>
                  {m} min
                </button>
              ))}
            </div>
          </div>
          <div className="filters" role="group" aria-label="Options">
            <button type="button" className={b.important ? 'on' : ''} aria-pressed={!!b.important} onClick={() => act(b.important ? 'Back to one gentle reminder.' : 'It will keep reminding you.', editItem(b, { important: !b.important }))}>
              Don&apos;t let me forget
            </button>
            <button type="button" className={b.okAtWork ? 'on' : ''} aria-pressed={!!b.okAtWork} onClick={() => act(b.okAtWork ? 'Kept out of work hours.' : 'It can go in work hours.', editItem(b, { okAtWork: !b.okAtWork }))}>
              OK during work
            </button>
          </div>
          <form
            className="field"
            onSubmit={(e) => {
              e.preventDefault()
              if (title.trim()) act('Renamed.', editItem(b, { title: title.trim() }))
            }}
          >
            <label htmlFor={`${id}-n`}>Name</label>
            <div className="inline-row">
              <input id={`${id}-n`} className="input" value={title} onChange={(e) => setTitle(e.target.value)} autoComplete="off" />
              <button type="submit" className="btn-outline" disabled={!title.trim() || title.trim() === b.title}>
                Rename
              </button>
            </div>
          </form>
        </>
      )}
    </Sheet>
  )
}

async function notDone(b: TimeBlock): Promise<Edit | undefined> {
  const before = await db.blocks.get(b.id)
  if (!before) return undefined
  await db.blocks.update(b.id, { done: false, actualEnd: undefined, actualStart: undefined })
  return { id: b.id, undo: async () => void (await db.blocks.put(before)) }
}
