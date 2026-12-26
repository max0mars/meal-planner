import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Check, Clock, Dices, Moon, Play, Plus, Volume2 } from 'lucide-react'
import MealSheet, { MealButtons } from '../components/MealSheet'
import Sheet, { UndoNote } from '../components/Sheet'
import { useDevice } from '../lib/device'
import { addDays } from '../lib/expiry'
import { dropBatch, moveBatch } from '../lib/kitchenEdit'
import { askedAboutMeal, changeUsual } from '../lib/mealEdit'
import { todayIso } from '../lib/pantry'
import { SLOT_LABEL, choiceLabel, shouldAskToChange, type PlannedMeal } from '../lib/usualWeek'
import AddSheet, { type Start } from '../time/AddSheet'
import { DEFAULT_NIGHT_TIME, DEFAULT_WEEK_PROMPT } from '../time/alerts'
import { MINUTE, atTime, endOf } from '../time/blocks'
import { taskMinutes, weekTray, type Day } from '../time/buildDay'
import { audioReady, audioSupported, unlockAudio } from '../time/chime'
import CountdownBar from '../time/CountdownBar'
import { clockLabel, durationLabel, startsInLabel } from '../time/format'
import ItemSheet, { type Run } from '../time/ItemSheet'
import { weekStart, weekdayOf } from '../time/schedule'
import { batchEdit, extendItem, finishItem, moveItem, startItem } from '../time/taskEdit'
import type { TimeBlock } from '../time/types'
import { useNow, useTimeline, type Timeline } from '../time/useTimeline'

/** The clock, what is on now, what is next, and the rest of the day. The home of the app and of the wall screen. */
export default function Today() {
  const today = todayIso(new Date(useNow()))
  const t = useTimeline(today)
  const { wall, sound } = useDevice()
  const [note, setNote] = useState<{ text: string; undo: () => Promise<unknown> } | null>(null)
  const [adding, setAdding] = useState<Start | null>(null)
  const [open, setOpen] = useState<TimeBlock | null>(null)
  const [meal, setMeal] = useState<PlannedMeal | null>(null)
  const [picking, setPicking] = useState(false)
  const [heard, setHeard] = useState(audioReady())
  if (!t) return <p className="muted">Loading…</p>

  const { settings } = t.data
  const fmt = settings.timeFormat
  const run: Run = async (text, action) => {
    const edit = await action
    setNote(edit ? { text, undo: edit.undo } : null)
  }
  const openBlock = (b: TimeBlock) => {
    const m = b.mealKey && t.meals.find((x) => x.id === b.mealKey)
    if (m) setMeal(m)
    else if (b.source !== 'meal' || b.batchId) setOpen(b)
  }
  const allDay = t.blocks.filter((b) => b.allDay)
  const rest = t.blocks.filter((b) => !b.done && !b.skipped && !b.allDay && b !== t.current && b !== t.next && (b.kind !== 'free' || b.actualStart != null) && (b.start > t.now || b.actualStart != null || (b.source === 'local' && !b.mealKey)))
  const done = t.blocks.filter((b) => b.done)
  const nextMeal = t.meals.find((m) => m.id === t.next?.mealKey)

  return (
    <section className="today">
      <header className="today-top">
        <h1 className="today-clock" aria-label={`Today, ${clockLabel(t.now, fmt)}`}>
          <time>{clockLabel(t.now, fmt)}</time>
        </h1>
        <p className="today-date">{new Date(t.now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        {allDay.length > 0 && <p className="hint">All day: {allDay.map((b) => b.title).join(', ')}</p>}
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

      <NowPanel t={t} run={run} onOpen={openBlock} onSwap={setMeal} />
      <Prompts t={t} run={run} onSwap={setMeal} />

      {t.next && (
        <button type="button" className="next-panel" onClick={() => openBlock(t.next!)}>
          <span className="now-card-kicker">Next{nextMeal ? `: ${SLOT_LABEL[nextMeal.slot]}` : ''}</span>
          <span className="next-title">{t.next.title}</span>
          <span>
            {startsInLabel(t.next.start - t.now)}{' '}
            <span className="muted">
              · {t.next.loose ? 'around ' : ''}
              {clockLabel(t.next.start, fmt)}
            </span>
          </span>
        </button>
      )}

      {rest.length > 0 && (
        <>
          <h2 className="group-title">Later today</h2>
          <ul className="day-list" aria-label="Later today">
            {rest.map((b) => (
              <li key={b.id}>
                <DayRow b={b} t={t} onOpen={() => openBlock(b)} />
              </li>
            ))}
          </ul>
        </>
      )}

      {t.overflow.length > 0 && (
        <div className="prompt soft" role="group" aria-label="No room today">
          <p>There is no room left today for {t.overflow.length === 1 ? 'this' : 'these'}. No problem.</p>
          {t.overflow.map((o) => {
            const b: TimeBlock = { ...o, start: t.now, loose: true }
            return (
              <div key={o.id} className="eat-actions">
                <strong>{o.title}</strong>
                <button type="button" className="btn-outline" onClick={() => run('Moved to tomorrow.', o.batchId ? batchEdit(o.batchId, () => moveBatch(o.batchId!, addDays(today, 1))) : moveItem(b, { date: addDays(today, 1) }))}>
                  Tomorrow
                </button>
                <button type="button" className="btn-quiet" onClick={() => openBlock(b)}>
                  More
                </button>
              </div>
            )
          })}
        </div>
      )}

      {done.length > 0 && (
        <details className="done-list">
          <summary>Done today ({done.length})</summary>
          <ul className="day-list">
            {done.map((b) => (
              <li key={b.id}>
                <DayRow b={b} t={t} onOpen={() => openBlock(b)} />
              </li>
            ))}
          </ul>
        </details>
      )}

      {t.stale && <p className="hint">Your calendar could not be reached, so its events may be out of date.</p>}
      {wall && sound && audioSupported() && !heard && (
        <button type="button" className="btn-quiet" onClick={async () => setHeard(await unlockAudio())}>
          <Volume2 size={20} aria-hidden /> Tap to turn the sound on
        </button>
      )}

      <div className="today-actions">
        <button type="button" className="btn-primary" onClick={() => setAdding({})}>
          <Plus size={24} aria-hidden /> Add
        </button>
        <button type="button" className="btn-outline" onClick={() => setPicking(true)}>
          <Dices size={24} aria-hidden /> Pick for me
        </button>
      </div>

      {adding && <AddSheet start={adding} onClose={() => setAdding(null)} onAdded={(text, edit) => setNote({ text, undo: edit.undo })} />}
      {open && <ItemSheet block={open} onClose={() => setOpen(null)} run={run} />}
      {meal && <MealSheet meal={meal} usual={t.data.usual} onClose={() => setMeal(null)} run={run} />}
      {picking && <PickForMe t={t} run={run} onClose={() => setPicking(false)} onAdd={() => { setPicking(false); setAdding({}) }} />}
    </section>
  )
}

/** One line of a day: when, and what. A worked-out time is marked, because it can still move. */
export function DayRow({ b, t, onOpen }: { b: TimeBlock; t: { data: Timeline['data']; meals: Day['meals'] }; onOpen: () => void }) {
  const fmt = t.data.settings.timeFormat
  const m = b.mealKey ? t.meals.find((x) => x.id === b.mealKey) : undefined
  return (
    <button type="button" className={`day-row${b.done ? ' done' : ''}${b.kind === 'meal' ? ' meal' : ''}${b.source === 'work' ? ' work' : ''}`} onClick={onOpen}>
      <span className="day-time">
        {b.loose && <span aria-label="around">~</span>}
        {b.allDay ? 'All day' : clockLabel(b.start, fmt)}
      </span>
      <span className="day-what">
        {m && <span className="hint">{SLOT_LABEL[m.slot]}</span>}
        <span>{b.title}</span>
        {(m?.note || b.spilled) && <span className="hint">{m?.note ?? `The ${b.part} is full, so it goes here`}</span>}
      </span>
      {b.done ? <Check size={20} aria-label="Done" /> : <span className="hint">{b.mealKey ? '' : b.source === 'work' ? `to ${clockLabel(endOf(b), fmt)}` : durationLabel(b.durationMin * MINUTE)}</span>}
    </button>
  )
}

function NowPanel({ t, run, onOpen, onSwap }: { t: Timeline; run: Run; onOpen: (b: TimeBlock) => void; onSwap: (m: PlannedMeal) => void }) {
  const { current: c, next, now } = t
  const fmt = t.data.settings.timeFormat
  const panel = (kicker: string, title: string, body: React.ReactNode, quiet = false) => (
    <section className={`now-panel${quiet ? ' quiet' : ''}`} aria-label="Now">
      <p className="now-card-kicker">{kicker}</p>
      <h2 className="now-title">{title}</h2>
      {body}
    </section>
  )
  if (!c) {
    return panel(
      'Now',
      next ? 'Free time' : 'Nothing planned',
      <>
        <p className="now-when">{next ? `${durationLabel(next.start - now)} until ${next.title}` : 'Add something, or let the app pick for you.'}</p>
      </>,
      true,
    )
  }
  const m = c.mealKey ? t.meals.find((x) => x.id === c.mealKey) : undefined
  if (m) {
    return panel(
      SLOT_LABEL[m.slot],
      m.label,
      <>
        {m.note && <p className="now-when">{m.note}</p>}
        <MealButtons meal={m} run={run} onSwap={() => onSwap(m)} />
      </>,
    )
  }
  const notToday = (
    <button type="button" className="btn-outline" onClick={() => onOpen(c)}>
      Not now
    </button>
  )
  if (c.batchId) {
    const recipe = t.data.recipes.find((r) => `Cook ${r.title}` === c.title)
    return panel(
      'Up now',
      c.title,
      <>
        <p className="now-when">{recipe?.activeMinutes ? `${recipe.activeMinutes} min hands-on, ` : ''}about {durationLabel(c.durationMin * MINUTE)} in all</p>
        <div className="big-actions">
          <Link to={c.href!} className="btn-primary">
            <Play size={20} aria-hidden /> Start cooking
          </Link>
          {notToday}
        </div>
      </>,
    )
  }
  const doneBtn = (primary: boolean) => (
    <button type="button" className={primary ? 'btn-primary' : 'btn-outline'} onClick={() => run(`${c.title} is done.`, finishItem(c))}>
      <Check size={20} aria-hidden /> Done
    </button>
  )
  const startBtn = (
    <button type="button" className="btn-primary" onClick={() => run(`Started ${c.title}.`, startItem(c))}>
      <Play size={20} aria-hidden /> Start
    </button>
  )
  if (c.loose) {
    return panel(
      'Up now',
      c.title,
      <>
        <p className="now-when">About {durationLabel(c.durationMin * MINUTE)}. Whenever you are ready.</p>
        <div className="big-actions">
          {startBtn}
          {doneBtn(false)}
          <button type="button" className="btn-outline" onClick={() => onOpen(c)}>
            Not today
          </button>
        </div>
      </>,
    )
  }
  const mine = c.source === 'local'
  return panel(
    'Now',
    c.title,
    <>
      <CountdownBar block={c} now={now} />
      <p className="muted">until {clockLabel(endOf(c), fmt)}</p>
      {mine && (
        <div className="big-actions">
          {c.actualStart == null && c.kind !== 'event' ? startBtn : null}
          {doneBtn(c.actualStart != null || c.kind === 'event')}
          <button type="button" className="btn-outline" onClick={() => run('15 more minutes.', extendItem(c, 15))}>
            <Clock size={20} aria-hidden /> More time
          </button>
          {c.kind !== 'free' && (
            <button type="button" className="btn-outline" onClick={() => onOpen(c)}>
              Not today
            </button>
          )}
        </div>
      )}
    </>,
  )
}

/** Quiet offers under Now: a meal to answer for, a cook still waiting, tomorrow, next week. Never more than two at once. */
function Prompts({ t, run, onSwap }: { t: Timeline; run: Run; onSwap: (m: PlannedMeal) => void }) {
  const { settings } = t.data
  const today = t.date
  const out: React.ReactNode[] = []

  // a meal whose time has gone by with no answer
  const unanswered = t.meals.filter((m) => !m.status && m.at + 20 * MINUTE <= t.now && m.id !== t.current?.mealKey && t.now < m.at + 180 * MINUTE).at(-1)
  if (unanswered) {
    out.push(
      <div key="meal" className="prompt" role="group" aria-label={`Did you eat ${SLOT_LABEL[unanswered.slot].toLowerCase()}?`}>
        <p>
          Did you eat {SLOT_LABEL[unanswered.slot].toLowerCase()}? It was <strong>{unanswered.label}</strong>.
        </p>
        <MealButtons meal={unanswered} run={run} onSwap={() => onSwap(unanswered)} />
      </div>,
    )
  }
  for (const b of t.data.batches.filter((x) => x.status === 'planned' && x.plannedFor && x.plannedFor < today)) {
    const title = t.data.recipes.find((r) => r.id === b.recipeId)?.title ?? 'Your batch'
    out.push(
      <div key={b.id} className="prompt soft" role="group" aria-label={`${title} is still waiting`}>
        <p>
          <strong>{title}</strong> is still waiting to be cooked. No problem.
        </p>
        <span className="eat-actions">
          <button type="button" className="btn-outline" onClick={() => run('On today.', batchEdit(b.id, () => moveBatch(b.id, today)))}>
            Cook today
          </button>
          <button type="button" className="btn-outline" onClick={() => run('Skipped. Those meals use their backups.', batchEdit(b.id, () => dropBatch(b.id)))}>
            Not this week
          </button>
        </span>
      </div>,
    )
  }
  for (const m of t.meals) {
    const swap = shouldAskToChange(today, m.slot, t.data.usual, t.data.plans)
    if (!swap) continue
    const what = choiceLabel(swap, { recipes: new Map(t.data.recipes.map((r) => [r.id, r])), weekly: settings.weeklyBatch })
    out.push(
      <div key={`ask${m.id}`} className="prompt soft" role="group" aria-label="Change this meal for good?">
        <p>
          You have swapped this {SLOT_LABEL[m.slot].toLowerCase()} three weeks running. Make it <strong>{what}</strong> every week?
        </p>
        <span className="eat-actions">
          <button type="button" className="btn-outline" onClick={() => run('Changed for every week.', changeUsual(m, swap))}>
            Yes, change it
          </button>
          <button type="button" className="btn-quiet" onClick={() => askedAboutMeal(m)}>
            No, leave it
          </button>
        </span>
      </div>,
    )
  }
  const week = settings.weekPrompt ?? DEFAULT_WEEK_PROMPT
  if (weekdayOf(today) === week.day && t.now >= atTime(today, week.time) && (settings.plannedWeek ?? '') < addDays(weekStart(today), 7)) {
    out.push(
      <Link key="week" to="/week?next=1" className="prompt soft link">
        Plan the week ahead
      </Link>,
    )
  }
  if (settings.checkedDay !== today && t.now >= atTime(today, settings.planPromptTime ?? DEFAULT_NIGHT_TIME)) {
    out.push(
      <Link key="night" to="/check" className="prompt soft link">
        <Moon size={20} aria-hidden /> Quick look at tomorrow
      </Link>,
    )
  }
  return <>{out.slice(0, 2)}</>
}

/** Stuck? One thing to do, chosen for you. The shortest first, since starting is the hard part. */
function PickForMe({ t, run, onClose, onAdd }: { t: Timeline; run: Run; onClose: () => void; onAdd: () => void }) {
  const [n, setN] = useState(0)
  const today: TimeBlock[] = [...t.blocks.filter((b) => b.loose && !b.batchId), ...t.overflow.map((o): TimeBlock => ({ ...o, start: t.now, loose: true }))].filter((b) => b.id !== t.current?.id || t.blocks.length === 1)
  const tray = weekTray(t.data.tasks, weekStart(t.date), t.date).map((x): TimeBlock => ({ id: x.id, title: x.title, kind: x.kind, start: t.now, durationMin: taskMinutes(x, t.data.history), source: 'local', loose: true, important: x.important, okAtWork: x.okAtWork, auto: true }))
  const options = [...(today.length ? today : t.current?.loose && !t.current.batchId ? [t.current] : []), ...tray].sort((a, b) => Number(!!b.important) - Number(!!a.important) || a.durationMin - b.durationMin)
  const b = options[n % Math.max(1, options.length)]
  return (
    <Sheet title="How about this?" onClose={onClose}>
      {b ? (
        <>
          <p className="now-title">{b.title}</p>
          <p className="now-when">About {durationLabel(b.durationMin * MINUTE)}. Just starting is enough.</p>
          <div className="big-actions">
            <button type="button" className="btn-primary" onClick={() => {
              run(`Started ${b.title}.`, startItem(b))
              onClose()
            }}>
              <Play size={20} aria-hidden /> Start
            </button>
            {options.length > 1 && (
              <button type="button" className="btn-outline" onClick={() => setN(n + 1)}>
                Something else
              </button>
            )}
          </div>
        </>
      ) : (
        <>
          <p className="lede">There is nothing waiting. You could rest, or add something.</p>
          <div className="big-actions">
            <button type="button" className="btn-primary" onClick={onAdd}>
              Add something
            </button>
          </div>
        </>
      )}
    </Sheet>
  )
}

