import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { Volume2 } from 'lucide-react'
import { todayIso } from '../lib/pantry'
import { useSettings } from '../lib/useKitchenData'
import { alertSettings, inQuietHours } from '../time/alerts'
import { endOf } from '../time/blocks'
import { audioReady, audioSupported, unlockAudio } from '../time/chime'
import { refreshCalendar, useCalendar } from '../time/calendarStore'
import CountdownBar from '../time/CountdownBar'
import { clockLabel, durationLabel, startsInLabel } from '../time/format'
import { useAlerts } from '../time/useAlerts'
import { useTimeline } from '../time/useTimeline'

/** Keeps the screen on while the display is open, where the browser allows it, and again after the tab comes back. */
function useWakeLock() {
  useEffect(() => {
    let lock: { release: () => Promise<void> } | null = null
    let cancelled = false
    const request = async () => {
      try {
        const next = await navigator.wakeLock?.request('screen')
        if (cancelled) await next?.release()
        else lock = next ?? null
      } catch {
        /* not allowed here: the OS setting in docs/pi-kiosk.md does the same job */
      }
    }
    void request()
    const back = () => document.visibilityState === 'visible' && void request()
    document.addEventListener('visibilitychange', back)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', back)
      void lock?.release()
    }
  }, [])
}

/** An always-on screen never navigates, so look for a new version every hour and reload into it when one takes over. */
function useUnattendedUpdates() {
  useEffect(() => {
    const sw = navigator.serviceWorker
    if (!sw) return
    const hadController = !!sw.controller
    const reload = () => hadController && window.location.reload()
    sw.addEventListener('controllerchange', reload)
    const timer = setInterval(() => void sw.getRegistration().then((r) => r?.update()), 60 * 60_000)
    return () => {
      sw.removeEventListener('controllerchange', reload)
      clearInterval(timer)
    }
  }, [])
}

/** The full-screen wall display: what is on, what is next, the rest of the day, and a calm warning before it changes. */
export default function Display() {
  const settings = useSettings()
  const timeline = useTimeline(todayIso())
  const calendar = useCalendar()
  const alerts = alertSettings(settings?.alerts)
  const format = settings?.timeFormat ?? '12h'
  const { active, acknowledge } = useAlerts(timeline?.blocks, alerts, format)
  const [soundOn, setSoundOn] = useState(audioReady())
  useWakeLock()
  useUnattendedUpdates()

  // wake and recover: ask Google again when the screen comes back or the connection returns
  useEffect(() => {
    const again = () => void refreshCalendar()
    window.addEventListener('online', again)
    document.addEventListener('visibilitychange', again)
    return () => {
      window.removeEventListener('online', again)
      document.removeEventListener('visibilitychange', again)
    }
  }, [])

  if (!settings || !timeline) return null
  const { current, next, now, blocks } = timeline
  const dim = inQuietHours(now, alerts.dimFrom, alerts.dimTo)
  // move the picture a few pixels each minute so no edge stays lit in one place
  const minute = Math.floor(now / 60_000)
  const shift = { transform: `translate(${(minute % 7) - 3}px, ${(Math.floor(minute / 7) % 7) - 3}px)` }
  const later = blocks.filter((b) => !b.done && !b.skipped && !b.allDay && b.kind !== 'free' && b.start > now && b !== next)
  const needsSound = alerts.sound && audioSupported() && !soundOn

  return (
    <div className={`display${dim ? ' dim' : ''}`} onClick={() => active && acknowledge()}>
      <div className="display-inner" style={shift}>
        <header className="display-top">
          <p className="display-clock" aria-label="Time now">
            {clockLabel(now, format)}
          </p>
          <p className="display-date">{new Date(now).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' })}</p>
        </header>

        {current ? (
          <section className="display-now" aria-label="Now">
            <p className="display-kicker">Now</p>
            <h1>{current.title}</h1>
            <CountdownBar block={current} now={now} />
            <p className="display-sub">until {clockLabel(endOf(current), format)}</p>
          </section>
        ) : (
          <section className="display-now" aria-label="Now">
            <p className="display-kicker">Now</p>
            <h1>Nothing on right now</h1>
          </section>
        )}

        {next && (
          <section className="display-next" aria-label="Next">
            <p className="display-kicker">Next</p>
            <h2>{next.title}</h2>
            <p className="display-sub">
              {clockLabel(next.start, format)}, {startsInLabel(next.start - now)}, {durationLabel(next.durationMin * 60_000)}
            </p>
          </section>
        )}

        {later.length > 0 && (
          <ol className="display-strip" aria-label="Later today">
            {later.slice(0, 6).map((b) => (
              <li key={b.id}>
                <span>{clockLabel(b.start, format)}</span> {b.title}
              </li>
            ))}
          </ol>
        )}

        <footer className="display-foot">
          {needsSound && (
            <button
              className="btn-outline"
              onClick={async (e) => {
                e.stopPropagation()
                setSoundOn(await unlockAudio())
              }}
            >
              <Volume2 size={20} aria-hidden /> Tap to turn the chime on
            </button>
          )}
          <span className="display-updated">
            {calendar.connected ? (calendar.stale ? 'Calendar may be out of date' : `Calendar updated ${clockLabel(calendar.fetchedAt, format)}`) : 'No calendar connected'}
          </span>
          <Link to="/settings" className="display-exit">
            Settings
          </Link>
        </footer>
      </div>

      {active && (
        <div className="display-alert" role="alert" onClick={acknowledge}>
          <p>{active.text}</p>
          <button className="btn-primary" onClick={acknowledge}>
            Got it
          </button>
        </div>
      )}
    </div>
  )
}
