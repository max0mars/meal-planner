import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { Plus, Trash2 } from 'lucide-react'
import { db } from '../db'
import { todayIso } from '../lib/pantry'
import { newRoutine } from '../time/routines'
import TimeStepper from '../components/TimeStepper'
import { useSettings } from '../lib/useKitchenData'
import { PART_LABEL } from '../time/schedule'
import { DAY_PARTS, type Routine } from '../time/types'

const WEEK = [
  { d: 1, label: 'Mon' }, { d: 2, label: 'Tue' }, { d: 3, label: 'Wed' }, { d: 4, label: 'Thu' }, { d: 5, label: 'Fri' }, { d: 6, label: 'Sat' }, { d: 0, label: 'Sun' },
]
const DURATIONS = [5, 10, 15, 30, 45, 60]

const describe = (r: Routine) => {
  const when = r.everyNDays ? `Every ${r.everyNDays === 1 ? 'day' : `${r.everyNDays} days`}` : r.days?.length ? WEEK.filter((w) => r.days!.includes(w.d)).map((w) => w.label).join(', ') : 'Every day'
  return `${when} · ${r.time ?? (r.part ? PART_LABEL[r.part].toLowerCase() : 'no set time')} · ${r.durationMin} min`
}

/** The things that repeat. Each makes its block on the day it is due, once. */
export default function Routines() {
  const routines = useLiveQuery(() => db.routines.toArray(), [])
  const [editing, setEditing] = useState<Routine | null>(null)
  if (!routines) return <p className="muted">Loading…</p>
  const sorted = [...routines].sort((a, b) => (a.time ?? '99').localeCompare(b.time ?? '99') || a.title.localeCompare(b.title))
  return (
    <section>
      <header className="page-head">
        <Link to="/settings" className="back">
          Settings
        </Link>
        <h1>Routines</h1>
        <p className="lede">Medication, chores, bills: say it once and it shows up on the right days.</p>
      </header>
      {editing ? (
        <RoutineForm key={editing.id} routine={editing} onDone={() => setEditing(null)} />
      ) : (
        <>
          <ul className="plan-list">
            {sorted.map((r) => (
              <li key={r.id} className={`plan-item${r.active ? '' : ' fixed'}`}>
                <span className="plan-title">
                  <button type="button" className="btn-quiet routine-name" onClick={() => setEditing(r)}>
                    {r.title}
                  </button>
                  <span className="muted">{describe(r)}</span>
                </span>
                <label className="check">
                  <input type="checkbox" checked={r.active} onChange={(e) => db.routines.update(r.id, { active: e.target.checked })} aria-label={`${r.title} is on`} /> On
                </label>
              </li>
            ))}
            {sorted.length === 0 && <li className="hint">No routines yet.</li>}
          </ul>
          <div className="eat-actions">
            <button type="button" className="btn-primary" onClick={() => setEditing(newRoutine(todayIso()))}>
              <Plus size={18} aria-hidden /> New routine
            </button>
          </div>
        </>
      )}
    </section>
  )
}

function RoutineForm({ routine, onDone }: { routine: Routine; onDone: () => void }) {
  const id = useId()
  const [r, setR] = useState(routine)
  const [mode, setMode] = useState<'days' | 'every'>(routine.everyNDays ? 'every' : 'days')
  const settings = useSettings()
  const isNew = routine.title === ''
  const valid = r.title.trim() !== '' && (mode === 'days' || (r.everyNDays ?? 0) >= 1)
  const save = async () => {
    const clean: Routine = { ...r, title: r.title.trim(), days: mode === 'days' ? r.days : undefined, everyNDays: mode === 'every' ? r.everyNDays : undefined }
    await db.routines.put(clean)
    onDone()
  }
  const toggleDay = (d: number) => setR({ ...r, days: r.days?.includes(d) ? r.days.filter((x) => x !== d) : [...(r.days ?? []), d] })
  return (
    <form
      className="plan-step"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid) save()
      }}
    >
      <div className="field">
        <label htmlFor={`${id}-title`}>What is it?</label>
        <input id={`${id}-title`} className="input" value={r.title} onChange={(e) => setR({ ...r, title: e.target.value })} autoComplete="off" placeholder="Take medication, water plants, pay rent…" />
      </div>
      <div className="field">
        <span className="legend">How often?</span>
        <div className="filters" role="group" aria-label="How often">
          <button type="button" className={mode === 'days' ? 'on' : ''} aria-pressed={mode === 'days'} onClick={() => setMode('days')}>
            On certain days
          </button>
          <button type="button" className={mode === 'every' ? 'on' : ''} aria-pressed={mode === 'every'} onClick={() => setMode('every')}>
            Every few days
          </button>
        </div>
        {mode === 'days' ? (
          <div className="filters" role="group" aria-label="Days">
            {WEEK.map((w) => (
              <button key={w.d} type="button" className={r.days?.includes(w.d) ? 'on' : ''} aria-pressed={!!r.days?.includes(w.d)} onClick={() => toggleDay(w.d)}>
                {w.label}
              </button>
            ))}
            <p className="hint">None picked means every day.</p>
          </div>
        ) : (
          <div className="plan-row">
            <label htmlFor={`${id}-n`} className="hint">
              Every
            </label>
            <input id={`${id}-n`} className="input" type="number" min={1} max={365} value={r.everyNDays ?? ''} onChange={(e) => setR({ ...r, everyNDays: e.target.value ? Number(e.target.value) : undefined })} />
            <span className="hint">days, starting today</span>
          </div>
        )}
      </div>
      <div className="field">
        <span className="legend">When?</span>
        <div className="filters" role="group" aria-label="Part of the day">
          {DAY_PARTS.map((p) => (
            <button key={p} type="button" className={!r.time && r.part === p ? 'on' : ''} aria-pressed={!r.time && r.part === p} onClick={() => setR({ ...r, part: p, time: undefined })}>
              {PART_LABEL[p]}
            </button>
          ))}
          <button type="button" className={r.time ? 'on' : ''} aria-pressed={!!r.time} onClick={() => setR({ ...r, time: r.time ?? '09:00', part: undefined })}>
            Exact time
          </button>
          <button type="button" className={!r.time && !r.part ? 'on' : ''} aria-pressed={!r.time && !r.part} onClick={() => setR({ ...r, time: undefined, part: undefined })}>
            Offer it when I add things
          </button>
        </div>
        {r.time && <TimeStepper label="At what time" value={r.time} onChange={(time) => setR({ ...r, time })} format={settings?.timeFormat ?? '12h'} />}
        <label className="check">
          <input type="checkbox" checked={!!r.important} onChange={(e) => setR({ ...r, important: e.target.checked || undefined })} /> Don&apos;t let me forget
        </label>
      </div>
      <div className="field">
        <span className="legend">How long?</span>
        <div className="filters" role="group" aria-label="How long">
          {DURATIONS.map((m) => (
            <button key={m} type="button" className={r.durationMin === m ? 'on' : ''} aria-pressed={r.durationMin === m} onClick={() => setR({ ...r, durationMin: m })}>
              {m} min
            </button>
          ))}
        </div>
      </div>
      <div className="eat-actions">
        <button type="submit" className="btn-primary" disabled={!valid}>
          Save
        </button>
        <button type="button" className="btn-quiet" onClick={onDone}>
          Cancel
        </button>
        {!isNew && (
          <button
            type="button"
            className="btn-quiet"
            onClick={async () => {
              await db.routines.delete(routine.id)
              onDone()
            }}
          >
            <Trash2 size={18} aria-hidden /> Delete
          </button>
        )}
      </div>
    </form>
  )
}
