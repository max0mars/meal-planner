import { useId } from 'react'
import { db } from '../db'
import { useSettings } from '../lib/useKitchenData'
import { DEFAULT_IDLE_MIN, DEFAULT_NIGHT_TIME, DEFAULT_WEEK_PROMPT } from '../time/alerts'
import { DEFAULT_DAY_HOURS, PART_LABEL } from '../time/schedule'
import { DAY_PARTS, type DayHours, type WorkDay } from '../time/types'
import { resolveWorkHours } from '../time/workHours'

const WEEK = [1, 2, 3, 4, 5, 6, 0]
const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const COMMUTE = [0, 10, 15, 20, 30, 45, 60, 90]
const IDLE = [0, 30, 45, 60, 90]

/** The shape of a day: work, when each part of the day begins, and when to be asked about plans. */
export default function TimePanel() {
  const settings = useSettings()
  const id = useId()
  if (!settings) return null
  const save = (changes: Partial<typeof settings>) => db.settings.update('settings', changes)
  const hours = resolveWorkHours(settings.workHours)
  const parts = settings.dayHours ?? DEFAULT_DAY_HOURS
  const week = settings.weekPrompt ?? DEFAULT_WEEK_PROMPT
  const setDay = (d: number, day: WorkDay | null) => save({ workHours: { ...hours, [d]: day } })
  // each part has to begin after the one before it, or the day makes no sense
  const setPart = (key: keyof DayHours, value: string) => {
    const next = { ...parts, [key]: value }
    const order = [...DAY_PARTS.map((p) => next[p]), next.end]
    if (value && order.every((t, i) => i === 0 || order[i - 1] < t)) void save({ dayHours: next })
  }
  return (
    <>
      <div className="block-head">
        <h2>Work hours</h2>
        <p>Tasks stay out of these unless you say they are OK during work.</p>
      </div>
      <div className="work-days">
        {WEEK.map((d) => {
          const day = hours[d]
          return (
            <div key={d} className="work-day" role="group" aria-label={DAY_NAME[d]}>
              <label className="check">
                <input type="checkbox" checked={!!day} onChange={(e) => setDay(d, e.target.checked ? { start: '09:00', end: '17:00' } : null)} /> {DAY_NAME[d]}
              </label>
              {day && (
                <>
                  <input className="input" type="time" aria-label={`${DAY_NAME[d]} from`} value={day.start} onChange={(e) => e.target.value && setDay(d, { ...day, start: e.target.value })} />
                  <input className="input" type="time" aria-label={`${DAY_NAME[d]} until`} value={day.end} onChange={(e) => e.target.value && setDay(d, { ...day, end: e.target.value })} />
                  <select className="input" aria-label={`${DAY_NAME[d]} where`} value={day.location ?? ''} onChange={(e) => setDay(d, { ...day, location: (e.target.value || undefined) as WorkDay['location'] })}>
                    <option value="">Office</option>
                    <option value="remote">Remote</option>
                  </select>
                </>
              )}
            </div>
          )
        })}
      </div>
      <div className="field">
        <span className="legend">Time to get to work</span>
        <div className="filters" role="group" aria-label="Time to get to work">
          {COMMUTE.map((m) => (
            <button key={m} type="button" className={(settings.commuteMin ?? 0) === m ? 'on' : ''} aria-pressed={(settings.commuteMin ?? 0) === m} onClick={() => save({ commuteMin: m })}>
              {m === 0 ? 'None' : `${m} min`}
            </button>
          ))}
        </div>
        <p className="hint">The reminder tells you when to leave. Remote days don&apos;t use it.</p>
      </div>

      <div className="block-head">
        <h2>Parts of the day</h2>
        <p>When each one begins. Nothing is planned after the day ends.</p>
      </div>
      <div className="part-times">
        {DAY_PARTS.map((p) => (
          <label key={p} className="field">
            {PART_LABEL[p]}
            <input className="input" type="time" value={parts[p]} onChange={(e) => setPart(p, e.target.value)} />
          </label>
        ))}
        <label className="field">
          Day ends
          <input className="input" type="time" value={parts.end} onChange={(e) => setPart('end', e.target.value)} />
        </label>
      </div>

      <div className="block-head">
        <h2>Meal times</h2>
      </div>
      <div className="part-times">
        {(['breakfast', 'lunch', 'dinner', 'snack'] as const).map((s) => (
          <label key={s} className="field">
            {s[0].toUpperCase() + s.slice(1)}
            <input className="input" type="time" value={settings.mealTimes[s]} onChange={(e) => e.target.value && save({ mealTimes: { ...settings.mealTimes, [s]: e.target.value } })} />
          </label>
        ))}
      </div>

      <div className="block-head">
        <h2>When to ask about plans</h2>
      </div>
      <div className="part-times">
        <label className="field">
          Look at tomorrow from
          <input className="input" type="time" value={settings.planPromptTime ?? DEFAULT_NIGHT_TIME} onChange={(e) => e.target.value && save({ planPromptTime: e.target.value })} />
        </label>
        <div className="field">
          <label htmlFor={`${id}-w`}>Plan the week on</label>
          <select id={`${id}-w`} className="input" value={week.day} onChange={(e) => save({ weekPrompt: { ...week, day: Number(e.target.value) } })}>
            {WEEK.map((d) => (
              <option key={d} value={d}>
                {DAY_NAME[d]}
              </option>
            ))}
          </select>
        </div>
        <label className="field">
          From
          <input className="input" type="time" aria-label="Plan the week from" value={week.time} onChange={(e) => e.target.value && save({ weekPrompt: { ...week, time: e.target.value } })} />
        </label>
      </div>
      <div className="field">
        <span className="legend">Ask what I am doing when nothing is started for</span>
        <div className="filters" role="group" aria-label="Ask what I am doing after">
          {IDLE.map((m) => (
            <button key={m} type="button" className={(settings.idleCheckMin ?? DEFAULT_IDLE_MIN) === m ? 'on' : ''} aria-pressed={(settings.idleCheckMin ?? DEFAULT_IDLE_MIN) === m} onClick={() => save({ idleCheckMin: m })}>
              {m === 0 ? 'Never' : `${m} min`}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="legend">Clock</span>
        <div className="filters" role="group" aria-label="Clock">
          {(['12h', '24h'] as const).map((f) => (
            <button key={f} type="button" className={settings.timeFormat === f ? 'on' : ''} aria-pressed={settings.timeFormat === f} onClick={() => save({ timeFormat: f })}>
              {f === '12h' ? '6:30 PM' : '18:30'}
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
