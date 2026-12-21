import { useId, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { db, type ResolvedSettings } from '../db'
import { addDays } from '../lib/expiry'
import { newId } from '../lib/ids'
import { todayIso } from '../lib/pantry'
import { useSettings } from '../lib/useKitchenData'
import { MINUTE, atTime, endOf, sortBlocks } from '../time/blocks'
import { clockLabel } from '../time/format'
import { blockChanged } from '../time/writeBack'
import { markInboxPlanned } from '../time/inbox'
import { routineBlockId, useMaterialiseRoutines } from '../time/routines'
import { clashes, placeBlocks, planWindows, type Flexible } from '../time/planDay'
import { suggestedDuration, useTransitionBuffer } from '../time/durations'
import { lastDuration, normalTitle, usePlanSources, type PlanSource } from '../time/planSources'
import type { BlockKind, TimeBlock, WorkLocation } from '../time/types'
import { useTimeline, type Timeline } from '../time/useTimeline'
import { resolveWorkHours, workDayOn } from '../time/workHours'
import type { MealSlot } from '../types'

type PlanSourceItems = PlanSource['items']
const DURATIONS = [15, 30, 45, 60, 90]
const MEAL_MINUTES = 30
const SLOTS: MealSlot[] = ['breakfast', 'lunch', 'dinner']
const NUDGE_MIN = 15

type Step = 'fixed' | 'flexible' | 'review'
const STEPS: { id: Step; label: string }[] = [
  { id: 'fixed', label: 'Fixed' },
  { id: 'flexible', label: 'Flexible' },
  { id: 'review', label: 'Review' },
]

interface Draft extends Flexible {
  key: string
  start: number
}

/** "Plan my day" in three short steps: what is fixed, what you would like to do, and a suggested order to check. */
export default function PlanDay() {
  const [params] = useSearchParams()
  const date = params.get('date') ?? todayIso()
  useMaterialiseRoutines(date)
  const settings = useSettings()
  const timeline = useTimeline(date)
  const sources = usePlanSources(date)
  const history = useLiveQuery(() => db.blocks.orderBy('start').reverse().limit(300).toArray(), [])
  if (!settings || !timeline || !sources || !history) return <p className="muted">Loading…</p>
  return <PlanDayFlow key={date} date={date} settings={settings} timeline={timeline} sources={sources} history={history} />
}

function PlanDayFlow({
  date, settings, timeline, sources, history,
}: {
  date: string
  settings: ResolvedSettings
  timeline: Timeline
  sources: NonNullable<ReturnType<typeof usePlanSources>>
  history: TimeBlock[]
}) {
  const navigate = useNavigate()
  const buffer = useTransitionBuffer()
  const [step, setStep] = useState<Step>('fixed')
  const hours = resolveWorkHours(settings.workHours)

  const [events, setEvents] = useState<{ key: string; title: string; start: number; durationMin: number }[]>([])
  // meals you usually plan start ticked; tasks put off from another day start on the list
  const [meals, setMeals] = useState<Partial<Record<MealSlot, boolean>>>(() => Object.fromEntries((settings.planSlots ?? ['lunch', 'dinner']).map((s) => [s, true])))
  const [location, setLocation] = useState<WorkLocation | ''>(() => settings.workLocations?.[date] ?? workDayOn(date, hours)?.location ?? '')
  const [wanted, setWanted] = useState<(Flexible & { key: string })[]>(() =>
    settings.planCarryOver?.date === date ? settings.planCarryOver.items.map((i) => ({ ...i, key: newId() })) : [],
  )
  const [useWork, setUseWork] = useState(false)
  const [drafts, setDrafts] = useState<Draft[]>([])
  const [overflow, setOverflow] = useState<(Flexible & { key: string })[]>([])

  const fmt = settings.timeFormat
  const isWorkDay = workDayOn(date, hours) != null

  const existing = timeline.blocks.filter((b) => !b.done && !b.skipped)
  const mealBlocks: Draft[] = SLOTS.filter((s) => meals[s] && !existing.some((b) => b.kind === 'meal' && normalTitle(b.title) === s)).map((s) => ({
    key: `meal-${s}`,
    title: s[0].toUpperCase() + s.slice(1),
    kind: 'meal',
    durationMin: MEAL_MINUTES,
    start: atTime(date, settings.mealTimes[s]),
  }))
  const fixedAll = [...existing, ...events, ...mealBlocks]

  const stepIndex = STEPS.findIndex((s) => s.id === step)

  const toReview = () => {
    const from = date === todayIso() ? timeline.now : undefined
    const { placed, overflow: left } = placeBlocks(fixedAll, wanted, planWindows(date, hours, { from, useWork }), buffer)
    const byTitle = new Map<string, (Flexible & { key: string })[]>()
    for (const w of wanted) byTitle.set(w.title, [...(byTitle.get(w.title) ?? []), w])
    setDrafts(placed.map((p) => ({ ...p, key: byTitle.get(p.title)?.shift()?.key ?? newId() })))
    setOverflow(left.map((l) => ({ ...l, key: byTitle.get(l.title)?.shift()?.key ?? newId() })))
    setStep('review')
  }

  const nudge = (key: string, minutes: number) => setDrafts((d) => d.map((x) => (x.key === key ? { ...x, start: x.start + minutes * MINUTE } : x)).sort((a, b) => a.start - b.start))
  const toEnd = (key: string) =>
    setDrafts((all) => {
      const others = all.filter((x) => x.key !== key)
      const last = Math.max(...fixedAll.map(endOf), ...others.map(endOf), 0)
      return [...others, { ...all.find((x) => x.key === key)!, start: last + buffer * MINUTE }].sort((a, b) => a.start - b.start)
    })

  const putOff = async (item: Flexible & { key: string }) => {
    const tomorrow = addDays(date, 1)
    const items = [...(settings.planCarryOver?.date === tomorrow ? settings.planCarryOver.items : []), { title: item.title, durationMin: item.durationMin, kind: item.kind }]
    await db.settings.update('settings', { planCarryOver: { date: tomorrow, items } })
    setOverflow((o) => o.filter((x) => x.key !== item.key))
  }

  const confirm = async () => {
    const make = (b: { title: string; start: number; durationMin: number; kind: BlockKind; routineId?: string }): TimeBlock => ({
      id: b.routineId ? routineBlockId(b.routineId, date) : newId(),
      title: b.title, kind: b.kind, start: b.start, durationMin: b.durationMin, source: 'local',
      ...(b.routineId ? { routineId: b.routineId } : {}),
      ...(location && b.kind !== 'meal' ? { location } : {}),
    })
    const rows = [...events.map((e) => make({ ...e, kind: 'event' })), ...mealBlocks.map(make), ...drafts.map(make)]
    await db.transaction('rw', db.blocks, db.settings, db.inbox, async () => {
      // a routine already on this day is never made twice
      const fresh = (await db.blocks.bulkGet(rows.map((r) => r.id))).map((have, i) => (have ? null : rows[i])).filter((r): r is TimeBlock => r != null)
      await db.blocks.bulkAdd(fresh)
      for (const b of fresh) blockChanged(b.id)
      for (const d of drafts) if (d.inboxId) await markInboxPlanned(d.inboxId)
      const stillCarried = settings.planCarryOver?.date === date ? undefined : settings.planCarryOver
      await db.settings.update('settings', {
        planCarryOver: stillCarried,
        workLocations: location ? { ...settings.workLocations, [date]: location } : settings.workLocations,
      })
    })
    navigate('/now')
  }

  return (
    <section>
      <header className="page-head">
        <Link to="/now" className="back">
          Now
        </Link>
        <h1>Plan {date === todayIso() ? 'today' : date === addDays(todayIso(), 1) ? 'tomorrow' : date}</h1>
        <ol className="plan-steps" aria-label="Steps">
          {STEPS.map((s, i) => (
            <li key={s.id} className={s.id === step ? 'on' : i < stepIndex ? 'done' : ''} aria-current={s.id === step ? 'step' : undefined}>
              {i + 1}. {s.label}
            </li>
          ))}
        </ol>
      </header>

      {step === 'fixed' && (
        <FixedStep
          existing={sortBlocks(existing)}
          events={events}
          setEvents={setEvents}
          meals={meals}
          setMeals={setMeals}
          mealTimes={settings.mealTimes}
          location={location}
          setLocation={setLocation}
          isWorkDay={isWorkDay}
          fmt={fmt}
          date={date}
          onNext={() => setStep('flexible')}
        />
      )}
      {step === 'flexible' && (
        <FlexibleStep
          wanted={wanted}
          setWanted={setWanted}
          sources={sources}
          history={history}
          isWorkDay={isWorkDay}
          useWork={useWork}
          setUseWork={setUseWork}
          onBack={() => setStep('fixed')}
          onNext={toReview}
        />
      )}
      {step === 'review' && (
        <div className="plan-review">
          <ul className="plan-list">
            {sortBlocks([...fixedAll.map((b) => ({ ...b, id: 'key' in b ? b.key : b.id, fixed: true })), ...drafts.map((d) => ({ ...d, id: d.key, fixed: false }))]).map((b) => {
              const clash = b.fixed ? undefined : clashes(b, fixedAll)
              return (
                <li key={b.id} className={`plan-item${b.fixed ? ' fixed' : ''}`}>
                  <span className="plan-time">{clockLabel(b.start, fmt)}</span>
                  <span className="plan-title">
                    {b.title} <span className="muted">· {b.durationMin} min</span>
                    {clash && <span className="line-note">Overlaps {clash}</span>}
                  </span>
                  {!b.fixed && (
                    <span className="plan-nudge">
                      <button type="button" className="icon-btn" aria-label={`Earlier: ${b.title}`} onClick={() => nudge(b.id, -NUDGE_MIN)}>
                        <ArrowUp size={20} aria-hidden />
                      </button>
                      <button type="button" className="icon-btn" aria-label={`Later: ${b.title}`} onClick={() => nudge(b.id, NUDGE_MIN)}>
                        <ArrowDown size={20} aria-hidden />
                      </button>
                      <button type="button" className="btn-quiet" onClick={() => toEnd(b.id)}>
                        To the end
                      </button>
                    </span>
                  )}
                </li>
              )
            })}
          </ul>
          {drafts.length === 0 && fixedAll.length === 0 && <p className="muted">Nothing on this day yet. That is fine: you can save it empty and add things as you go.</p>}
          {overflow.length > 0 && (
            <div className="prompt soft" role="group" aria-label="Did not fit">
              <p>There was not room for {overflow.length === 1 ? 'this' : 'these'} today. No problem: put {overflow.length === 1 ? 'it' : 'them'} off or let {overflow.length === 1 ? 'it' : 'them'} go.</p>
              {overflow.map((o) => (
                <div key={o.key} className="eat-actions">
                  <strong>{o.title}</strong> <span className="muted">{o.durationMin} min</span>
                  <button type="button" className="btn-outline" onClick={() => putOff(o)}>
                    Tomorrow
                  </button>
                  <button type="button" className="btn-quiet" onClick={() => setOverflow((x) => x.filter((y) => y.key !== o.key))}>
                    Drop
                  </button>
                </div>
              ))}
            </div>
          )}
          <div className="eat-actions">
            <button type="button" className="btn-primary" onClick={confirm}>
              Looks good
            </button>
            <button type="button" className="btn-quiet" onClick={() => setStep('flexible')}>
              Back
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

function FixedStep({
  existing, events, setEvents, meals, setMeals, mealTimes, location, setLocation, isWorkDay, fmt, date, onNext,
}: {
  existing: TimeBlock[]
  events: { key: string; title: string; start: number; durationMin: number }[]
  setEvents: (e: { key: string; title: string; start: number; durationMin: number }[]) => void
  meals: Partial<Record<MealSlot, boolean>>
  setMeals: (m: Partial<Record<MealSlot, boolean>>) => void
  mealTimes: Record<MealSlot, string>
  location: WorkLocation | ''
  setLocation: (l: WorkLocation | '') => void
  isWorkDay: boolean
  fmt: '12h' | '24h'
  date: string
  onNext: () => void
}) {
  const id = useId()
  const [title, setTitle] = useState('')
  const [time, setTime] = useState('12:00')
  const [minutes, setMinutes] = useState(60)
  const add = () => {
    if (!title.trim()) return
    setEvents([...events, { key: newId(), title: title.trim(), start: atTime(date, time), durationMin: minutes }])
    setTitle('')
  }
  return (
    <div className="plan-step">
      {isWorkDay && (
        <div className="field">
          <span className="legend">Where are you working?</span>
          <div className="filters" role="group" aria-label="Where are you working">
            {(['office', 'remote'] as const).map((l) => (
              <button key={l} type="button" className={location === l ? 'on' : ''} aria-pressed={location === l} onClick={() => setLocation(location === l ? '' : l)}>
                {l === 'office' ? 'Office' : 'Remote'}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="field">
        <span className="legend">Meals to include</span>
        <div className="filters" role="group" aria-label="Meals to include">
          {SLOTS.map((s) => (
            <button key={s} type="button" className={meals[s] ? 'on' : ''} aria-pressed={!!meals[s]} onClick={() => setMeals({ ...meals, [s]: !meals[s] })}>
              {s[0].toUpperCase() + s.slice(1)} · {clockLabel(atTime(date, mealTimes[s]), fmt)}
            </button>
          ))}
        </div>
      </div>

      <div className="field">
        <span className="legend">Already on this day</span>
        {existing.length === 0 && events.length === 0 && <p className="hint">Nothing yet.</p>}
        <ul className="plan-list">
          {existing.map((b) => (
            <li key={b.id} className="plan-item fixed">
              <span className="plan-time">{clockLabel(b.start, fmt)}</span>
              <span className="plan-title">
                {b.title} <span className="muted">· {b.durationMin} min</span>
              </span>
            </li>
          ))}
          {events.map((e) => (
            <li key={e.key} className="plan-item fixed">
              <span className="plan-time">{clockLabel(e.start, fmt)}</span>
              <span className="plan-title">
                {e.title} <span className="muted">· {e.durationMin} min</span>
              </span>
              <button type="button" className="icon-btn" aria-label={`Remove ${e.title}`} onClick={() => setEvents(events.filter((x) => x.key !== e.key))}>
                <X size={20} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="field">
        <label htmlFor={`${id}-t`}>Add something at a set time</label>
        <input id={`${id}-t`} className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Dentist, a call, pick up the kids…" autoComplete="off" />
        <div className="plan-row">
          <label htmlFor={`${id}-at`} className="hint">
            At
          </label>
          <input id={`${id}-at`} className="input" type="time" value={time} onChange={(e) => setTime(e.target.value)} />
          <label htmlFor={`${id}-for`} className="hint">
            For
          </label>
          <select id={`${id}-for`} className="input" value={minutes} onChange={(e) => setMinutes(Number(e.target.value))}>
            {DURATIONS.map((m) => (
              <option key={m} value={m}>
                {m} min
              </option>
            ))}
          </select>
          <button type="button" className="btn-outline" onClick={add}>
            <Plus size={18} aria-hidden /> Add
          </button>
        </div>
      </div>

      <div className="eat-actions">
        <button type="button" className="btn-primary" onClick={onNext}>
          Next
        </button>
      </div>
    </div>
  )
}

function FlexibleStep({
  wanted, setWanted, sources, history, isWorkDay, useWork, setUseWork, onBack, onNext,
}: {
  wanted: (Flexible & { key: string })[]
  setWanted: (w: (Flexible & { key: string })[]) => void
  sources: NonNullable<ReturnType<typeof usePlanSources>>
  history: TimeBlock[]
  isWorkDay: boolean
  useWork: boolean
  setUseWork: (v: boolean) => void
  onBack: () => void
  onNext: () => void
}) {
  const id = useId()
  const [title, setTitle] = useState('')
  const [minutes, setMinutes] = useState<number | null>(null)
  const usual = title.trim() ? suggestedDuration(title, history) : null
  const learned = usual?.minutes ?? (title.trim() ? lastDuration(title, history) : null)
  const shown = minutes ?? learned ?? 30
  const add = (t: string, m: number, kind: BlockKind = 'task', extra: Pick<Flexible, 'routineId' | 'inboxId'> = {}) => {
    if (!t.trim()) return
    setWanted([...wanted, { key: newId(), title: t.trim(), durationMin: m, kind, ...extra }])
    setTitle('')
    setMinutes(null)
  }
  const open = (items: PlanSourceItems) => items.filter((i) => !wanted.some((w) => normalTitle(w.title) === normalTitle(i.title)))
  return (
    <div className="plan-step">
      <ul className="plan-list">
        {wanted.map((w) => (
          <li key={w.key} className="plan-item">
            <span className="plan-title">
              {w.title} <span className="muted">· {w.durationMin} min</span>
            </span>
            <button type="button" className="icon-btn" aria-label={`Remove ${w.title}`} onClick={() => setWanted(wanted.filter((x) => x.key !== w.key))}>
              <X size={20} aria-hidden />
            </button>
          </li>
        ))}
        {wanted.length === 0 && <li className="hint">Nothing yet. Add what you would like to get done, or skip ahead.</li>}
      </ul>

      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault()
          add(title, shown)
        }}
      >
        <label htmlFor={`${id}-t`}>What would you like to do?</label>
        <input id={`${id}-t`} className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Emails, laundry, a walk…" autoComplete="off" />
        <div className="filters" role="group" aria-label="How long">
          {DURATIONS.map((m) => (
            <button key={m} type="button" className={m === shown ? 'on' : ''} aria-pressed={m === shown} onClick={() => setMinutes(m)}>
              {m} min
            </button>
          ))}
        </div>
        {learned != null && minutes == null && (
          <p className="hint">{usual ? `You usually take ${usual.minutes} min (from ${usual.samples} times). Pick a time below to change it.` : `Last time this took ${learned} min.`}</p>
        )}
        <button type="submit" className="btn-outline">
          <Plus size={18} aria-hidden /> Add to the day
        </button>
      </form>

      {sources.map((src) => {
        const items = open(src.items)
        return (
          items.length > 0 && (
            <div className="field" key={src.id}>
              <span className="legend">{src.label}</span>
              <div className="filters" role="group" aria-label={src.label}>
                {items.map((i) => (
                  <button key={i.key} type="button" onClick={() => add(i.title, i.durationMin, i.kind, { routineId: i.routineId, inboxId: i.inboxId })}>
                    {i.title} · {i.durationMin} min
                  </button>
                ))}
              </div>
            </div>
          )
        )
      })}

      {isWorkDay && (
        <label className="check">
          <input type="checkbox" checked={useWork} onChange={(e) => setUseWork(e.target.checked)} /> Also use my work hours
        </label>
      )}

      <div className="eat-actions">
        <button type="button" className="btn-primary" onClick={onNext}>
          Suggest an order
        </button>
        <button type="button" className="btn-quiet" onClick={onBack}>
          Back
        </button>
      </div>
    </div>
  )
}
