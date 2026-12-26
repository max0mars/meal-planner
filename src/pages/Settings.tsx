import { useId, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'
import { db, withDefaults, type ResolvedSettings } from '../db'
import BackupPanel from '../components/BackupPanel'
import AlertsPanel from '../components/AlertsPanel'
import CalendarPanel from '../components/CalendarPanel'
import DevicePanel from '../components/DevicePanel'
import TimePanel from '../components/TimePanel'
import SyncPanel from '../components/SyncPanel'
import { CUISINE_REGIONS, cuisineRegion, normalizeRegions } from '../lib/cuisine'
import { useSettings } from '../lib/useKitchenData'
import type { Settings as SettingsType } from '../types'

/** After how many hours without eating Now gives a gentle nudge. 0 is off. */
const NUDGE_HOURS = [0, 4, 5, 6]

/**
 * A number that saves as you type, as long as it is in range. What you are typing stays as typed, so a half-finished
 * number is never replaced under you. Percentages are shown as whole numbers (15) and saved as shares (0.15).
 */
function NumberSetting({
  label,
  hint,
  value,
  min,
  max,
  unit,
  percent = false,
  onCommit,
}: {
  label: string
  hint?: string
  value: number
  min: number
  max: number
  unit: string
  percent?: boolean
  onCommit: (v: number) => void
}) {
  const id = useId()
  const shown = percent ? Math.round(value * 100) : value
  const [text, setText] = useState(String(shown))
  const n = Number(text)
  const valid = text.trim() !== '' && Number.isFinite(n) && n >= min && n <= max
  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <div className="with-unit">
        <input
          id={id}
          className="input"
          type="number"
          inputMode="decimal"
          min={min}
          max={max}
          value={text}
          aria-invalid={!valid}
          onChange={(e) => {
            setText(e.target.value)
            const v = Number(e.target.value)
            if (e.target.value.trim() !== '' && Number.isFinite(v) && v >= min && v <= max) onCommit(percent ? v / 100 : v)
          }}
        />
        <span className="unit">{unit}</span>
      </div>
      {!valid && (
        <p className="field-error">
          Enter a number from {min} to {max}.
        </p>
      )}
      {hint && <p className="hint">{hint}</p>}
    </div>
  )
}

export default function Settings() {
  const settings = useSettings()
  const recipes = useLiveQuery(() => db.recipes.toArray(), [])
  if (!settings) return <p className="muted">Loading…</p>

  // how many of your recipes are in each region
  const regionCounts = new Map<string, number>(CUISINE_REGIONS.map((r) => [r.name, 0]))
  for (const r of recipes ?? []) {
    const region = cuisineRegion(r.cuisine)
    if (region) regionCounts.set(region, (regionCounts.get(region) ?? 0) + 1)
  }

  // Each change is applied to the latest saved settings inside a transaction, so two quick taps run one after the other
  // and both count, instead of the second overwriting the first with a stale copy.
  const update = (change: Partial<SettingsType> | ((latest: ResolvedSettings) => Partial<SettingsType>)) =>
    db.transaction('rw', db.settings, async () => {
      const latest = withDefaults(await db.settings.get('settings'))
      const next = { ...latest, ...(typeof change === 'function' ? change(latest) : change) }
      // the older on/off flag follows the list of cuisines, so both always agree
      await db.settings.put({ ...next, preferFamiliar: (next.preferredCuisines?.length ?? 0) > 0 })
    })
  const toggleCuisine = (name: string) =>
    update((s) => ({ preferredCuisines: normalizeRegions(s.preferredCuisines.includes(name) ? s.preferredCuisines.filter((x) => x !== name) : [...s.preferredCuisines, name]) }))
  return (
    <section>
      <header className="page-head">
        <h1>Settings</h1>
      </header>

      <Link to="/inbox" className="setting-link">
        <span>
          <strong>Inbox</strong>
          <span className="hint">Thoughts you captured, waiting to go in a day.</span>
        </span>
        <ChevronRight size={24} aria-hidden />
      </Link>

      <Link to="/routines" className="setting-link">
        <span>
          <strong>Routines</strong>
          <span className="hint">Things that repeat: medication, chores, bills.</span>
        </span>
        <ChevronRight size={24} aria-hidden />
      </Link>

      <Link to="/time-insights" className="setting-link">
        <span>
          <strong>How long things take</strong>
          <span className="hint">What you planned next to what it really took.</span>
        </span>
        <ChevronRight size={24} aria-hidden />
      </Link>

      <TimePanel />
      <AlertsPanel />
      <DevicePanel />
      <SyncPanel />
      <CalendarPanel />

      <div className="block-head">
        <h2>Food</h2>
      </div>
      <Link to="/ingredients" className="setting-link">
        <span>
          <strong>Foods and sensitivities</strong>
          <span className="hint">Mark what to limit or avoid, and add your own foods.</span>
        </span>
        <ChevronRight size={24} aria-hidden />
      </Link>

      <div className="block-head">
        <h2>How you eat</h2>
        <p>Used to count how many days of food you have ready, and how big a batch cook to make.</p>
      </div>
      <div className="dates">
        <NumberSetting
          label="Portions a day"
          hint="Proper meals or big snacks on a usual day. Grazing counts."
          value={settings.portionsPerDay}
          min={1}
          max={5}
          unit="a day"
          onCommit={(v) => update({ portionsPerDay: Math.round(v) })}
        />
        <NumberSetting label="A batch cook covers" value={settings.coastDays} min={2} max={4} unit="days" onCommit={(v) => update({ coastDays: Math.round(v) })} />
      </div>

      <div className="block-head">
        <h2>Nudge when I haven&apos;t eaten</h2>
        <p>Only inside the app: Food puts the easiest option first and says how long it has been.</p>
      </div>
      <div className="filters" role="group" aria-label="Nudge when I haven't eaten">
        {NUDGE_HOURS.map((h) => (
          <button key={h} aria-pressed={settings.eatNudgeHours === h} className={settings.eatNudgeHours === h ? 'on' : ''} onClick={() => update({ eatNudgeHours: h })}>
            {h === 0 ? 'Off' : `After ${h} hours`}
          </button>
        ))}
      </div>

      <div className="block-head">
        <h2>Calories and protein</h2>
        <p>Off unless you want them. When on, Food shows what you have eaten today against these.</p>
      </div>
      <div className="filters" role="group" aria-label="Show calories and protein">
        <button aria-pressed={!settings.showNutrition} className={!settings.showNutrition ? 'on' : ''} onClick={() => update({ showNutrition: false })}>
          Don&apos;t show
        </button>
        <button aria-pressed={settings.showNutrition} className={settings.showNutrition ? 'on' : ''} onClick={() => update({ showNutrition: true })}>
          Show
        </button>
      </div>
      {settings.showNutrition && (
        <div className="dates">
          <NumberSetting label="Calories" value={settings.kcalTarget} min={1000} max={6000} unit="kcal" onCommit={(v) => update({ kcalTarget: v })} />
          <NumberSetting label="Protein" value={settings.proteinTarget} min={20} max={400} unit="g" onCommit={(v) => update({ proteinTarget: v })} />
        </div>
      )}

      <div className="block-head">
        <h2>Light-sensitivity limits</h2>
        <p>
          A recipe is hidden when a Light food is more than this share of its weight, or when all its Light foods together are more than the
          combined limit.
        </p>
      </div>
      <div className="dates">
        <NumberSetting
          label="One food at most"
          value={settings.defaultLightThresholdPct}
          min={1}
          max={50}
          unit="%"
          percent
          onCommit={(v) => update({ defaultLightThresholdPct: v })}
        />
        <NumberSetting
          label="All together at most"
          value={settings.combinedLightCapPct}
          min={5}
          max={80}
          unit="%"
          percent
          onCommit={(v) => update({ combinedLightCapPct: v })}
        />
      </div>

      <div className="block-head">
        <h2>Everyday meals</h2>
        <p>The recipe library can show just the kinds of food you pick. Choose as many as you like, or none. Recipes you write yourself always count.</p>
      </div>
      <div className="filters" role="group" aria-label="Cuisines to prefer">
        {CUISINE_REGIONS.map((region) => {
          const on = settings.preferredCuisines.includes(region.name)
          return (
            <button key={region.name} aria-pressed={on} className={on ? 'on' : ''} onClick={() => toggleCuisine(region.name)}>
              {region.name}
              <span className="count">{regionCounts.get(region.name) ?? 0}</span>
            </button>
          )
        })}
      </div>
      {settings.preferredCuisines.length > 0 && (
        <button className="btn-quiet" onClick={() => update({ preferredCuisines: [] })}>
          Clear all
        </button>
      )}

      <BackupPanel />
    </section>
  )
}
