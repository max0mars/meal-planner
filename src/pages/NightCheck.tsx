import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Plus } from 'lucide-react'
import MealSheet from '../components/MealSheet'
import { UndoNote } from '../components/Sheet'
import { db } from '../db'
import { addDays } from '../lib/expiry'
import { thawOne } from '../lib/kitchenEdit'
import { todayIso } from '../lib/pantry'
import { where } from '../lib/portions'
import type { PlannedMeal } from '../lib/usualWeek'
import AddSheet from '../time/AddSheet'
import { taskMinutes, unfinished } from '../time/buildDay'
import ItemSheet, { type Run } from '../time/ItemSheet'
import { weekStart } from '../time/schedule'
import { dropItem, moveItem } from '../time/taskEdit'
import type { TimeBlock } from '../time/types'
import { useDays, useNow } from '../time/useTimeline'
import { DayRow } from './Today'

/** The night before: what is left from today, then tomorrow. Everything stays unless you say otherwise. */
export default function NightCheck() {
  const navigate = useNavigate()
  const today = todayIso(new Date(useNow()))
  const tomorrow = addDays(today, 1)
  const got = useDays([today, tomorrow])
  const [note, setNote] = useState<{ text: string; undo: () => Promise<unknown> } | null>(null)
  const [open, setOpen] = useState<TimeBlock | null>(null)
  const [meal, setMeal] = useState<PlannedMeal | null>(null)
  const [adding, setAdding] = useState(false)
  if (!got) return <p className="muted">Loading…</p>
  const [now, next] = got.days

  const run: Run = async (text, action) => {
    const edit = await action
    setNote(edit ? { text, undo: edit.undo } : null)
  }
  const old = unfinished(got.data, got.now)
  const loose = (t: { id: string }) => ({ start: got.now, loose: true, source: 'local' as const, ...t })
  const left: TimeBlock[] = [
    ...old.tasks.map((t) => ({ ...loose(t), title: t.title, kind: t.kind, durationMin: taskMinutes(t, got.data.history) })),
    ...old.blocks,
    ...now.blocks.filter((b) => b.loose && !b.batchId && !b.routineId),
    ...now.overflow.filter((o) => !o.batchId && !o.routineId).map((o): TimeBlock => ({ ...o, start: got.now, loose: true })),
  ]
  const frozen = next.meals.filter((m) => m.portion && where(m.portion) === 'freezer')
  const finish = async () => {
    await db.settings.update('settings', { checkedDay: today })
    navigate('/today')
  }

  return (
    <section>
      <header className="page-head">
        <h1>Tomorrow</h1>
        <p className="lede">Everything here stays as it is unless you change it.</p>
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

      {left.length > 0 && (
        <>
          <h2 className="group-title">Still want to?</h2>
          <ul className="inbox-list" aria-label="Still want to?">
            {left.map((b) => (
              <li key={b.id} className="inbox-item">
                <span className="inbox-text">{b.title}</span>
                <span className="eat-actions">
                  <button type="button" className="btn-outline" aria-label={`Tomorrow: ${b.title}`} onClick={() => run('Moved to tomorrow.', moveItem(b, { date: tomorrow }))}>
                    Tomorrow
                  </button>
                  <button type="button" className="btn-outline" aria-label={`Later this week: ${b.title}`} onClick={() => run('Kept for the week.', moveItem(b, { week: weekStart(tomorrow) }))}>
                    Later this week
                  </button>
                  <button type="button" className="btn-quiet" aria-label={`Drop: ${b.title}`} onClick={() => run('Let go.', dropItem(b))}>
                    Drop
                  </button>
                </span>
              </li>
            ))}
          </ul>
        </>
      )}

      {frozen.map((m) => (
        <div key={m.id} className="prompt" role="group" aria-label={`Take out ${m.label}`}>
          <p>
            <strong>{m.label}</strong> is in the freezer. Move one portion to the fridge tonight.
          </p>
          <span className="eat-actions">
            <button type="button" className="btn-outline" onClick={() => run('It is in the fridge.', thawOne(m.portion!.id))}>
              Done, it is in the fridge
            </button>
          </span>
        </div>
      ))}

      <h2 className="group-title">Tomorrow so far</h2>
      <ul className="day-list" aria-label="Tomorrow so far">
        {next.blocks.map((b) => (
          <li key={b.id}>
            <DayRow
              b={b}
              t={{ data: got.data, meals: next.meals }}
              onOpen={() => {
                const m = next.meals.find((x) => x.id === b.mealKey)
                if (m) setMeal(m)
                else setOpen(b)
              }}
            />
          </li>
        ))}
        {next.blocks.length === 0 && <li className="hint">Nothing yet. An empty day is fine.</li>}
      </ul>
      {next.overflow.length > 0 && <p className="hint">Too full to fit: {next.overflow.map((o) => o.title).join(', ')}. They will wait for a gap.</p>}

      <div className="today-actions">
        <button type="button" className="btn-primary" onClick={finish}>
          Looks good
        </button>
        <button type="button" className="btn-outline" onClick={() => setAdding(true)}>
          <Plus size={24} aria-hidden /> Add
        </button>
      </div>
      {adding && <AddSheet date={tomorrow} onClose={() => setAdding(false)} onAdded={(text, edit) => setNote({ text, undo: edit.undo })} />}
      {open && <ItemSheet block={open} onClose={() => setOpen(null)} run={run} />}
      {meal && <MealSheet meal={meal} usual={got.data.usual} onClose={() => setMeal(null)} run={run} />}
    </section>
  )
}
