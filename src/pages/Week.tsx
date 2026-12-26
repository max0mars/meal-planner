import { useId, useState, type DragEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react'
import MealSheet from '../components/MealSheet'
import Sheet, { UndoNote } from '../components/Sheet'
import { db } from '../db'
import { addDays } from '../lib/expiry'
import { formatDate, todayIso } from '../lib/pantry'
import type { PlannedMeal } from '../lib/usualWeek'
import AddSheet from '../time/AddSheet'
import { MINUTE, atTime, dayBounds } from '../time/blocks'
import { taskMinutes, weekTray, type Day } from '../time/buildDay'
import { clockLabel, dayName } from '../time/format'
import ItemSheet, { type Run } from '../time/ItemSheet'
import { DEFAULT_DAY_HOURS, weekDates, weekStart } from '../time/schedule'
import { moveItem, pinItem } from '../time/taskEdit'
import { applyTemplate, saveTemplate } from '../time/templates'
import type { TimeBlock } from '../time/types'
import { useDays, useNow } from '../time/useTimeline'
import { DayRow } from './Today'

const SNAP = 15
const canMove = (b: TimeBlock) => b.source === 'local' && !b.done && !b.routineId && b.actualStart == null

/**
 * The week. By touch: tap Add on a day, or tap a thing to move it. On a computer you can also drag things between days, or
 * switch to hours and drag them to an exact time.
 */
export default function Week() {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const today = todayIso(new Date(useNow()))
  const [monday, setMonday] = useState(() => addDays(weekStart(today), params.get('next') ? 7 : 0))
  const dates = weekDates(monday)
  const got = useDays(dates)
  const [note, setNote] = useState<{ text: string; undo: () => Promise<unknown> } | null>(null)
  const [adding, setAdding] = useState<{ date: string | null } | null>(null)
  const [open, setOpen] = useState<{ block: TimeBlock; unscheduled?: boolean } | null>(null)
  const [meal, setMeal] = useState<PlannedMeal | null>(null)
  const [hoursView, setHoursView] = useState(false)
  const [templates, setTemplates] = useState(false)
  if (!got) return <p className="muted">Loading…</p>

  const { days, data, now } = got
  const run: Run = async (text, action) => {
    const edit = await action
    setNote(edit ? { text, undo: edit.undo } : null)
  }
  const tray = weekTray(data.tasks, monday, today).map((t): TimeBlock => ({ id: t.id, title: t.title, kind: t.kind, start: now, durationMin: taskMinutes(t, data.history), source: 'local', part: t.part, loose: true, auto: true, important: t.important, okAtWork: t.okAtWork, prepMin: t.prepMin }))
  const overflow = (d: Day) => d.overflow.filter((o) => !o.batchId).map((o): TimeBlock => ({ ...o, start: Math.max(now, dayBounds(d.date).start + 12 * 60 * MINUTE), loose: true }))
  const all = new Map([...tray, ...days.flatMap((d) => [...d.blocks, ...overflow(d)])].map((b) => [b.id, b]))
  const isPast = monday < weekStart(today)
  const openBlock = (d: Day, b: TimeBlock) => {
    const m = d.meals.find((x) => x.id === b.mealKey)
    if (m) setMeal(m)
    else if (b.source !== 'meal' || b.batchId) setOpen({ block: b })
  }

  const dropOn = (action: (b: TimeBlock, e: DragEvent) => void) => ({
    onDragOver: (e: DragEvent) => e.preventDefault(),
    onDrop: (e: DragEvent) => {
      e.preventDefault()
      const b = all.get(e.dataTransfer.getData('text/plain'))
      if (b && canMove(b)) action(b, e)
    },
  })
  const drag = (b: TimeBlock) => (canMove(b) ? { draggable: true, onDragStart: (e: DragEvent) => e.dataTransfer.setData('text/plain', b.id) } : {})
  // a day without a part of the day chosen keeps the part it had
  const toDay = (date: string) => dropOn((b) => run(`Moved to ${dayName(date, today)}.`, moveItem(b, { date })))

  const planned = async () => {
    await db.settings.update('settings', { plannedWeek: monday })
    navigate('/today')
  }

  return (
    <section>
      <header className="page-head week-head">
        <h1>{monday === weekStart(today) ? 'This week' : monday === addDays(weekStart(today), 7) ? 'Next week' : `Week of ${formatDate(monday)}`}</h1>
        <span className="eat-actions">
          <button type="button" className="icon-btn" aria-label="Week before" onClick={() => setMonday(addDays(monday, -7))}>
            <ChevronLeft size={24} aria-hidden />
          </button>
          <button type="button" className="icon-btn" aria-label="Week after" onClick={() => setMonday(addDays(monday, 7))}>
            <ChevronRight size={24} aria-hidden />
          </button>
          <button type="button" className={`btn-outline wide-only${hoursView ? ' on' : ''}`} aria-pressed={hoursView} onClick={() => setHoursView(!hoursView)}>
            Show hours
          </button>
          <button type="button" className="btn-outline" onClick={() => setTemplates(true)}>
            Saved weeks
          </button>
          {monday > today && (
            <button type="button" className="btn-primary" onClick={planned}>
              That&apos;s the week
            </button>
          )}
        </span>
      </header>
      {note && (
        <UndoNote
          text={note.text}
          onUndo={async () => {
            await note.undo()
            setNote(null)
          }}
        />
      )}
      {data.usual.length === 0 && (
        <p className="prompt soft">
          <span>
            Meals can fill themselves in every week. <Link to="/meals">Set up your usual week</Link>
          </span>
        </p>
      )}

      {!isPast && (
        <section className="week-tray" aria-label="Sometime this week" {...dropOn((b) => run('Kept for the week.', moveItem(b, { week: monday })))}>
          <h2 className="group-title">Sometime this week</h2>
          <div className="task-tiles">
            {tray.map((b) => (
              <button key={b.id} type="button" onClick={() => setOpen({ block: b, unscheduled: true })} {...drag(b)}>
                {b.title}
              </button>
            ))}
            <button type="button" className="add-tile" onClick={() => setAdding({ date: null })}>
              <Plus size={20} aria-hidden /> Add to the week
            </button>
          </div>
        </section>
      )}

      {hoursView ? (
        <Hours days={days} today={today} data={data} drag={drag} onOpen={openBlock} dropAt={(date, start) => dropOn((b) => run(`Set for ${clockLabel(start, data.settings.timeFormat)}, ${dayName(date, today)}.`, pinItem(b, start)))} />
      ) : (
        <div className="week-grid">
          {days.map((d) => (
            <section key={d.date} className={`week-day${d.date === today ? ' is-today' : ''}${d.date < today ? ' past' : ''}`} aria-label={formatDate(d.date)} {...(d.date < today ? {} : toDay(d.date))}>
              <h2 className="group-title">
                {dayName(d.date, today)} <span className="count">{formatDate(d.date).replace(/^\w+,?\s*/, '')}</span>
              </h2>
              <ul className="day-list">
                {d.blocks
                  .filter((b) => b.source !== 'meal' || b.mealKey || b.batchId)
                  .map((b) => (
                    <li key={b.id} {...drag(b)}>
                      <DayRow b={b} t={{ data, meals: d.meals }} onOpen={() => openBlock(d, b)} />
                    </li>
                  ))}
                {overflow(d).map((b) => (
                  <li key={b.id} className="line-note" {...drag(b)}>
                    <button type="button" className="btn-quiet" onClick={() => setOpen({ block: b })}>
                      No room for {b.title}
                    </button>
                  </li>
                ))}
              </ul>
              {d.date >= today && (
                <button type="button" className="btn-quiet" aria-label={`Add to ${dayName(d.date, today)}`} onClick={() => setAdding({ date: d.date })}>
                  <Plus size={18} aria-hidden /> Add
                </button>
              )}
            </section>
          ))}
        </div>
      )}

      {adding && (
        <AddSheet
          date={adding.date}
          dates={dates.filter((d) => d >= today)}
          onClose={() => setAdding(null)}
          onAdded={(text, edit) => setNote({ text, undo: edit.undo })}
        />
      )}
      {open && <ItemSheet block={open.block} unscheduled={open.unscheduled} dates={dates.filter((d) => d >= today)} onClose={() => setOpen(null)} run={run} />}
      {meal && <MealSheet meal={meal} usual={data.usual} onClose={() => setMeal(null)} run={run} />}
      {templates && <Templates monday={monday} onClose={() => setTemplates(false)} run={run} />}
    </section>
  )
}

/** The week against the clock, for a computer. Dropping something sets that exact time. */
function Hours({
  days, today, data, drag, dropAt, onOpen,
}: {
  days: Day[]
  today: string
  data: NonNullable<ReturnType<typeof useDays>>['data']
  drag: (b: TimeBlock) => object
  dropAt: (date: string, start: number) => { onDrop: (e: DragEvent) => void; onDragOver: (e: DragEvent) => void }
  onOpen: (d: Day, b: TimeBlock) => void
}) {
  const hours = data.settings.dayHours ?? DEFAULT_DAY_HOURS
  const first = Number(hours.morning.slice(0, 2))
  const last = Math.max(first + 1, Math.ceil(Number(hours.end.slice(0, 2)) + Number(hours.end.slice(3)) / 60))
  const minutes = (last - first) * 60
  const pct = (m: number) => `${(m / minutes) * 100}%`
  return (
    <div className="hours" style={{ '--hours': last - first } as React.CSSProperties}>
      <div className="hours-scale" aria-hidden>
        {Array.from({ length: last - first }, (_, i) => (
          <span key={i} style={{ top: pct(i * 60) }}>
            {clockLabel(new Date(2000, 0, 1, first + i).getTime(), data.settings.timeFormat)}
          </span>
        ))}
      </div>
      {days.map((d) => {
        const begin = atTime(d.date, hours.morning.slice(0, 2) + ':00')
        return (
          <section key={d.date} aria-label={formatDate(d.date)} className={d.date === today ? 'is-today' : ''}>
            <h2 className="group-title">{dayName(d.date, today)}</h2>
            <div
              className="hours-day"
              onDragOver={(e) => d.date >= today && e.preventDefault()}
              onDrop={(e) => {
                if (d.date < today) return
                const box = e.currentTarget.getBoundingClientRect()
                const m = Math.round((((e.clientY - box.top) / box.height) * minutes) / SNAP) * SNAP
                dropAt(d.date, begin + m * MINUTE).onDrop(e)
              }}
            >
              {d.blocks
                .filter((b) => !b.allDay && (b.source !== 'meal' || b.mealKey || b.batchId))
                .map((b) => {
                  const top = (b.start - begin) / MINUTE
                  if (top + b.durationMin <= 0 || top >= minutes) return null
                  return (
                    <button
                      key={b.id}
                      type="button"
                      className={`hour-block ${b.source === 'work' ? 'work' : b.kind}${b.loose ? ' loose' : ''}${b.done ? ' done' : ''}`}
                      style={{ top: pct(Math.max(0, top)), height: pct(Math.min(b.durationMin, minutes - top)) }}
                      onClick={() => onOpen(d, b)}
                      {...drag(b)}
                    >
                      {b.title}
                    </button>
                  )
                })}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function Templates({ monday, onClose, run }: { monday: string; onClose: () => void; run: Run }) {
  const id = useId()
  const saved = useLiveQuery(() => db.weekTemplates.toArray(), [])
  const [name, setName] = useState('')
  return (
    <Sheet title="Saved weeks" onClose={onClose}>
      <p className="lede">Save this week&apos;s tasks to use again. Routines and meals repeat by themselves, so they are left out.</p>
      <form
        className="field"
        onSubmit={async (e) => {
          e.preventDefault()
          if (!name.trim()) return
          run(`Saved ${name.trim()}.`, saveTemplate(name.trim(), monday))
          onClose()
        }}
      >
        <label htmlFor={`${id}-n`}>Save this week as</label>
        <div className="inline-row">
          <input id={`${id}-n`} className="input" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" placeholder="Normal week" />
          <button type="submit" className="btn-outline" disabled={!name.trim()}>
            Save
          </button>
        </div>
      </form>
      {(saved ?? []).length > 0 && (
        <ul className="pick-list">
          {saved!.map((t) => (
            <li key={t.id}>
              <span>
                <strong>{t.name}</strong>
                <span className="hint">
                  {t.items.length} {t.items.length === 1 ? 'thing' : 'things'}
                </span>
              </span>
              <span className="eat-actions">
                <button type="button" className="btn-outline" onClick={() => { run(`Added ${t.name}.`, applyTemplate(t, monday)); onClose() }}>
                  Add to this week
                </button>
                <button type="button" className="icon-btn" aria-label={`Delete ${t.name}`} onClick={() => run(`Deleted ${t.name}.`, db.weekTemplates.delete(t.id).then(() => ({ id: t.id, undo: async () => void (await db.weekTemplates.put(t)) })))}>
                  <Trash2 size={20} aria-hidden />
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  )
}
