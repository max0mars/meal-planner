import { db } from '../db'
import { useSettings } from '../lib/useKitchenData'
import { alertSettings } from '../time/alerts'

const LEADS = [1, 2, 5, 10, 15, 30]
const REPEATS = [0, 1, 3, 5, 10]

/** How reminders behave, on every device (Settings). */
export default function AlertsPanel() {
  const settings = useSettings()
  if (!settings) return null
  const a = alertSettings(settings.alerts)
  const save = (patch: Partial<typeof a>) => db.settings.update('settings', { alerts: { ...a, ...patch } })
  const toggle = (n: number) => save({ leadMin: a.leadMin.includes(n) ? a.leadMin.filter((x) => x !== n) : [...a.leadMin, n].sort((x, y) => y - x) })
  return (
    <section aria-labelledby="alerts-h">
      <div className="block-head">
        <h2 id="alerts-h">Reminders</h2>
      </div>
      <p className="hint">How long before something starts or ends to say so. Appointments, meals, work and anything marked “Don’t let me forget” repeat until you tap them.</p>
      <div className="filters" role="group" aria-label="Warn me before">
        {LEADS.map((n) => (
          <button key={n} className={a.leadMin.includes(n) ? 'on' : ''} aria-pressed={a.leadMin.includes(n)} onClick={() => toggle(n)}>
            {n} min
          </button>
        ))}
      </div>
      <label className="field check">
        <input type="checkbox" checked={a.sound} onChange={(e) => save({ sound: e.target.checked })} /> Play a chime
      </label>
      <label className="field check">
        <input type="checkbox" checked={a.voice !== false} onChange={(e) => save({ voice: e.target.checked })} /> Read important ones out loud
      </label>
      <div className="field">
        <span className="legend">Repeat important ones</span>
        <div className="filters" role="group" aria-label="Repeat important ones">
          {REPEATS.map((n) => (
            <button key={n} className={a.repeatMin === n ? 'on' : ''} aria-pressed={a.repeatMin === n} onClick={() => save({ repeatMin: n })}>
              {n === 0 ? 'Never' : `Every ${n} min`}
            </button>
          ))}
        </div>
      </div>
      <div className="field-row">
        <label className="field">
          Quiet from
          <input className="input" type="time" value={a.quietFrom ?? ''} onChange={(e) => save({ quietFrom: e.target.value })} />
        </label>
        <label className="field">
          until
          <input className="input" type="time" value={a.quietTo ?? ''} onChange={(e) => save({ quietTo: e.target.value })} />
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          Dim wall screens from
          <input className="input" type="time" value={a.dimFrom ?? ''} onChange={(e) => save({ dimFrom: e.target.value })} />
        </label>
        <label className="field">
          until
          <input className="input" type="time" value={a.dimTo ?? ''} onChange={(e) => save({ dimTo: e.target.value })} />
        </label>
      </div>
    </section>
  )
}
