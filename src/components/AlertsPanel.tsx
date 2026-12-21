import { db } from '../db'
import { useSettings } from '../lib/useKitchenData'
import { alertSettings } from '../time/alerts'

const LEADS = [1, 2, 5, 10, 15, 30]

/** How the wall display warns you (Settings). Shown with the rest of the time settings. */
export default function AlertsPanel() {
  const settings = useSettings()
  if (!settings) return null
  const a = alertSettings(settings.alerts)
  const save = (patch: Partial<typeof a>) => db.settings.update('settings', { alerts: { ...a, ...patch } })
  const toggle = (n: number) => save({ leadMin: a.leadMin.includes(n) ? a.leadMin.filter((x) => x !== n) : [...a.leadMin, n].sort((x, y) => y - x) })
  return (
    <section aria-labelledby="alerts-h">
      <h2 id="alerts-h">Warnings on the wall display</h2>
      <p className="hint">Open the display at /display. A gentle note appears this many minutes before something starts or ends.</p>
      <div className="filters" role="group" aria-label="Warn me before">
        {LEADS.map((n) => (
          <button key={n} className={a.leadMin.includes(n) ? 'on' : ''} aria-pressed={a.leadMin.includes(n)} onClick={() => toggle(n)}>
            {n} min
          </button>
        ))}
      </div>
      <label className="field check">
        <input type="checkbox" checked={a.sound} onChange={(e) => save({ sound: e.target.checked })} /> Play a soft chime
      </label>
      <div className="field-row">
        <label className="field">
          Quiet from
          <input className="input" type="time" value={a.quietFrom ?? ''} onChange={(e) => save({ quietFrom: e.target.value || undefined })} />
        </label>
        <label className="field">
          until
          <input className="input" type="time" value={a.quietTo ?? ''} onChange={(e) => save({ quietTo: e.target.value || undefined })} />
        </label>
      </div>
      <div className="field-row">
        <label className="field">
          Dim the display from
          <input className="input" type="time" value={a.dimFrom ?? ''} onChange={(e) => save({ dimFrom: e.target.value || undefined })} />
        </label>
        <label className="field">
          until
          <input className="input" type="time" value={a.dimTo ?? ''} onChange={(e) => save({ dimTo: e.target.value || undefined })} />
        </label>
      </div>
    </section>
  )
}
