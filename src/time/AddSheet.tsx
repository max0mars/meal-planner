import { useId, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import Sheet from '../components/Sheet'
import TimeStepper from '../components/TimeStepper'
import { db } from '../db'
import { addDays } from '../lib/expiry'
import { todayIso } from '../lib/pantry'
import { useSettings } from '../lib/useKitchenData'
import type { Edit } from './blockEdit'
import { atTime } from './blocks'
import { taskMinutes } from './buildDay'
import { clockLabel, dayName } from './format'
import { addInboxItem, markInboxPlanned } from './inbox'
import { usePlanSources, type Flexible } from './planSources'
import { newRoutine } from './routines'
import { DEFAULT_DAY_HOURS, PART_LABEL, partWindow, weekStart, weekdayOf } from './schedule'
import { addPinned, addTask, startItem } from './taskEdit'
import { DAY_PARTS, type DayPart } from './types'

const LENGTHS = [15, 30, 45, 60, 90]
const PREP = [0, 10, 20, 30, 60]
type Repeat = 'never' | 'daily' | 'weekdays' | 'weekly'
const REPEATS: { id: Repeat; label: string }[] = [
  { id: 'never', label: 'Just once' },
  { id: 'daily', label: 'Every day' },
  { id: 'weekdays', label: 'Weekdays' },
  { id: 'weekly', label: 'Every week' },
]

/** Days to pick from: the week from today, or the week you are looking at. */
export function DayChips({ dates, value, onChange, week }: { dates: string[]; value: string | null; onChange: (date: string | null) => void; week?: string }) {
  return (
    <div className="filters" role="group" aria-label="Which day">
      {dates.map((d) => (
        <button key={d} type="button" className={value === d ? 'on' : ''} aria-pressed={value === d} onClick={() => onChange(d)}>
          {dayName(d)}
        </button>
      ))}
      {week && (
        <button type="button" className={value === null ? 'on' : ''} aria-pressed={value === null} onClick={() => onChange(null)}>
          {week === weekStart(todayIso()) ? 'Sometime this week' : 'Sometime that week'}
        </button>
      )}
    </div>
  )
}

export interface Start {
  title?: string
  inboxId?: string
}

/**
 * Add something: say what (or tap a tile), then tap a part of the day, and it is in. The time is worked out. Everything
 * else is optional and out of the way under "More options".
 */
export default function AddSheet({
  onClose, onAdded, date: firstDate, dates, start = {}, canKeep = true,
}: {
  onClose: () => void
  onAdded: (text: string, edit: Edit) => void
  /** Null starts on "sometime this week". */
  date?: string | null
  dates?: string[]
  start?: Start
  /** Offer to keep it as a thought for later. */
  canKeep?: boolean
}) {
  const id = useId()
  const [opened] = useState(() => Date.now())
  const today = todayIso()
  const settings = useSettings()
  const days = dates ?? Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const [date, setDate] = useState<string | null>(firstDate === undefined ? days[0] : firstDate)
  const week = weekStart(days[0])
  const [picked, setPicked] = useState<Partial<Flexible>>({ inboxId: start.inboxId })
  const [title, setTitle] = useState(start.title ?? '')
  const [more, setMore] = useState(false)
  const [minutes, setMinutes] = useState<number | null>(null)
  const [time, setTime] = useState<string | null>(null)
  const [repeat, setRepeat] = useState<Repeat>('never')
  const [important, setImportant] = useState(false)
  const [okAtWork, setOkAtWork] = useState(false)
  const [prep, setPrep] = useState(0)
  const sources = usePlanSources(date ?? today)
  const history = useLiveQuery(() => db.blocks.orderBy('start').reverse().limit(300).toArray(), [])
  if (!settings || !sources || !history) return null

  const hours = settings.dayHours ?? DEFAULT_DAY_HOURS
  const name = title.trim()
  const usual = name ? taskMinutes({ title: name, routineId: picked.routineId }, history) : 30
  const pinned = time != null && date != null
  const open = DAY_PARTS.filter((p) => date !== today || partWindow(today, p, hours).end > opened)
  const typed = name.toLowerCase()
  const shown = sources.map((s) => ({ ...s, items: s.items.filter((i) => !typed || (i.title.toLowerCase().includes(typed) && i.title !== name)) })).filter((s) => s.items.length > 0)

  const finish = (text: string, edit: Edit) => {
    onAdded(text, edit)
    onClose()
  }

  const add = async (part?: DayPart) => {
    if (!name) return
    const extras = { important: important || undefined, okAtWork: okAtWork || undefined, prepMin: prep || undefined }
    if (repeat !== 'never') {
      const from = date ?? today
      const routine = {
        ...newRoutine(from), title: name, durationMin: minutes ?? usual, important: important || undefined, ...(pinned ? { time } : { part: part ?? 'morning' }),
        ...(repeat === 'daily' ? {} : { days: repeat === 'weekdays' ? [1, 2, 3, 4, 5] : [weekdayOf(from)] }),
      }
      await db.routines.add(routine)
      const inbox = picked.inboxId ? await markInboxPlanned(picked.inboxId) : undefined
      return finish(`${name} now repeats.`, {
        id: routine.id,
        undo: async () => {
          await db.routines.delete(routine.id)
          await inbox?.undo()
        },
      })
    }
    if (pinned) {
      const edit = await addPinned({ title: name, kind: 'event', start: atTime(date, time), durationMin: minutes ?? usual, ...extras })
      const inbox = picked.inboxId ? await markInboxPlanned(picked.inboxId) : undefined
      return finish(`Added ${name} at ${clockLabel(atTime(date, time), settings.timeFormat)}.`, {
        id: edit.id,
        undo: async () => {
          await edit.undo()
          await inbox?.undo()
        },
      })
    }
    const edit = await addTask({ title: name, kind: picked.kind ?? 'task', ...(date ? { date, part } : { week }), durationMin: minutes ?? undefined, inboxId: picked.inboxId, routineId: picked.routineId, ...extras })
    finish(`Added ${name}${date ? ` to ${dayName(date).toLowerCase().replace(/^(?!today|tomorrow)./, (c) => c.toUpperCase())}` : ''}.`, edit)
  }

  const startNow = async () => {
    const edit = await addTask({ title: name, kind: picked.kind ?? 'task', date: today, durationMin: minutes ?? usual, inboxId: picked.inboxId, routineId: picked.routineId, important: important || undefined, okAtWork: okAtWork || undefined })
    const started = await startItem({ id: edit.id, title: name, kind: picked.kind ?? 'task', start: opened, durationMin: minutes ?? usual, source: 'local', routineId: picked.routineId, important: important || undefined, loose: true, auto: true })
    finish(`Started ${name}.`, {
      id: edit.id,
      undo: async () => {
        await started?.undo()
        await edit.undo()
      },
    })
  }

  return (
    <Sheet
      title="Add something"
      onClose={onClose}
      actions={
        <div className="part-buttons" role="group" aria-label="When">
          {date == null ? (
            <button type="button" className="btn-primary" disabled={!name} onClick={() => add()}>
              Add to the week
            </button>
          ) : pinned ? (
            <button type="button" className="btn-primary" disabled={!name} onClick={() => add()}>
              Add at {clockLabel(atTime(date, time), settings.timeFormat)}
            </button>
          ) : (
            <>
              {open.map((p) => (
                <button key={p} type="button" className="btn-primary" disabled={!name} onClick={() => add(p)}>
                  {PART_LABEL[p]}
                </button>
              ))}
              {repeat === 'never' && (
                <button type="button" className="btn-outline" disabled={!name} onClick={() => add()}>
                  Any time
                </button>
              )}
              {repeat === 'never' && date === today && (
                <button type="button" className="btn-outline" disabled={!name} onClick={startNow}>
                  Start now
                </button>
              )}
            </>
          )}
        </div>
      }
    >
      <div className="field">
        <label htmlFor={`${id}-t`}>What?</label>
        <input id={`${id}-t`} className="input big" value={title} onChange={(e) => { setTitle(e.target.value); setPicked({ inboxId: start.inboxId }) }} autoComplete="off" placeholder="Laundry, call Sam, a walk…" />
      </div>
      <DayChips dates={days} value={date} onChange={setDate} week={week} />

      {shown.map((s) => (
        <div className="field" key={s.id}>
          <span className="legend">{s.label}</span>
          <div className="task-tiles" role="group" aria-label={s.label}>
            {s.items.slice(0, 8).map((i) => (
              <button key={i.key} type="button" className={title === i.title ? 'on' : ''} aria-pressed={title === i.title} onClick={() => { setTitle(i.title); setPicked(i) }}>
                {i.title}
              </button>
            ))}
          </div>
        </div>
      ))}

      {!more ? (
        <div className="eat-actions">
          <button type="button" className="btn-quiet" onClick={() => setMore(true)}>
            More options
          </button>
          {canKeep && !start.inboxId && (
            <button type="button" className="btn-quiet" disabled={!name} onClick={async () => { const e = await addInboxItem(name); if (e) finish('Kept for later in your inbox.', e) }}>
              Just keep the thought
            </button>
          )}
        </div>
      ) : (
        <div className="plan-step">
          <div className="field">
            <span className="legend">How long?</span>
            <div className="filters" role="group" aria-label="How long">
              <button type="button" className={minutes == null ? 'on' : ''} aria-pressed={minutes == null} onClick={() => setMinutes(null)}>
                Usual ({usual} min)
              </button>
              {LENGTHS.map((m) => (
                <button key={m} type="button" className={minutes === m ? 'on' : ''} aria-pressed={minutes === m} onClick={() => setMinutes(m)}>
                  {m} min
                </button>
              ))}
            </div>
          </div>
          {date != null && (
            <div className="field">
              <span className="legend">Exact time</span>
              <label className="check">
                <input type="checkbox" checked={time != null} onChange={(e) => setTime(e.target.checked ? '12:00' : null)} /> It has to be at a set time
              </label>
              {time != null && <TimeStepper label="Time" value={time} onChange={setTime} format={settings.timeFormat} />}
            </div>
          )}
          <div className="field">
            <span className="legend">Repeat</span>
            <div className="filters" role="group" aria-label="Repeat">
              {REPEATS.map((r) => (
                <button key={r.id} type="button" className={repeat === r.id ? 'on' : ''} aria-pressed={repeat === r.id} onClick={() => setRepeat(r.id)}>
                  {r.label}
                </button>
              ))}
            </div>
          </div>
          {repeat === 'never' && (
            <div className="field">
              <span className="legend">Time to get ready or get there first</span>
              <div className="filters" role="group" aria-label="Time to get ready">
                {PREP.map((m) => (
                  <button key={m} type="button" className={prep === m ? 'on' : ''} aria-pressed={prep === m} onClick={() => setPrep(m)}>
                    {m === 0 ? 'None' : `${m} min`}
                  </button>
                ))}
              </div>
            </div>
          )}
          <label className="check">
            <input type="checkbox" checked={important} onChange={(e) => setImportant(e.target.checked)} /> Don&apos;t let me forget
          </label>
          {repeat === 'never' && (
            <label className="check">
              <input type="checkbox" checked={okAtWork} onChange={(e) => setOkAtWork(e.target.checked)} /> OK during work
            </label>
          )}
        </div>
      )}
    </Sheet>
  )
}
