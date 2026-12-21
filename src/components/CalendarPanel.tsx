import { useId, useState } from 'react'
import { CalendarDays } from 'lucide-react'
import { db } from '../db'
import { useSettings } from '../lib/useKitchenData'
import { useCalendar, refreshCalendar } from '../time/calendarStore'
import { CalendarClient, CalendarError, clearCache } from '../time/googleCalendar'

/** Connect Google Calendar through your own worker (see worker/README.md), pick which calendar, or disconnect. */
export default function CalendarPanel() {
  const settings = useSettings()
  const calendar = useCalendar()
  const id = useId()
  const [url, setUrl] = useState('')
  const [secret, setSecret] = useState('')
  const [choices, setChoices] = useState<{ id: string; name: string; primary: boolean }[] | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!settings) return null
  const config = settings.calendar

  const connect = async () => {
    setBusy(true)
    setMessage(null)
    try {
      const found = await new CalendarClient({ workerUrl: url.trim(), secret: secret.trim(), calendarId: 'primary' }).calendars()
      setChoices(found)
      const primary = found.find((c) => c.primary) ?? found[0]
      await db.settings.update('settings', { calendar: { workerUrl: url.trim(), secret: secret.trim(), calendarId: primary?.id ?? 'primary' } })
      setSecret('')
    } catch (e) {
      setMessage(e instanceof CalendarError && e.status === 401 ? 'The worker did not accept that secret.' : 'Could not reach the worker. Check the address and your connection.')
    }
    setBusy(false)
  }
  const choose = async (calendarId: string) => {
    if (config) clearCache(config.calendarId)
    await db.settings.update('settings', { calendar: { ...config!, calendarId } })
  }
  const loadChoices = async () => {
    try {
      setChoices(await new CalendarClient(config!).calendars())
    } catch {
      setMessage('Could not load your calendars. Are you online?')
    }
  }
  const disconnect = async () => {
    if (config) clearCache(config.calendarId)
    await db.settings.update('settings', { calendar: undefined })
    setChoices(null)
  }

  return (
    <>
      <div className="block-head">
        <h2>Google Calendar</h2>
        <p>See your calendar events on the timeline, and send what you plan here to your calendar. Google stays the source of truth for events.</p>
      </div>
      {!config ? (
        <form
          className="field"
          onSubmit={(e) => {
            e.preventDefault()
            connect()
          }}
        >
          <label htmlFor={`${id}-url`}>Worker address</label>
          <input id={`${id}-url`} className="input" type="url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://planner-calendar.you.workers.dev" autoComplete="off" />
          <label htmlFor={`${id}-secret`}>Shared secret</label>
          <input id={`${id}-secret`} className="input" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" />
          <p className="hint">Set up once, following worker/README.md. The secret stays on your devices.</p>
          <button type="submit" className="btn-outline" disabled={busy || !url.trim() || !secret.trim()}>
            Connect
          </button>
        </form>
      ) : (
        <div className="notice" role="status" aria-label="Calendar status">
          <p>
            <CalendarDays size={18} aria-hidden /> Connected to <strong>{choices?.find((c) => c.id === config.calendarId)?.name ?? (config.calendarId === 'primary' ? 'your main calendar' : config.calendarId)}</strong>
          </p>
          <p>{calendar.stale ? 'Offline: showing the last copy, which may be out of date.' : calendar.fetchedAt ? 'Up to date.' : 'Fetching…'}</p>
          {choices && (
            <div className="field">
              <label htmlFor={`${id}-cal`}>Which calendar</label>
              <select id={`${id}-cal`} className="input" value={config.calendarId} onChange={(e) => choose(e.target.value)}>
                {choices.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                    {c.primary ? ' (main)' : ''}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="filters">
            <button type="button" onClick={() => refreshCalendar()}>
              Refresh now
            </button>
            {!choices && (
              <button type="button" onClick={loadChoices}>
                Change calendar
              </button>
            )}
            <button type="button" onClick={disconnect}>
              Disconnect
            </button>
          </div>
        </div>
      )}
      {message && (
        <p className="field-error" role="alert">
          {message}
        </p>
      )}
    </>
  )
}
