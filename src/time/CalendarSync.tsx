import { useEffect } from 'react'
import { useSettings } from '../lib/useKitchenData'
import { setCalendarState, resetCalendarState, setRefresher } from './calendarStore'
import { CalendarClient, cacheBlocks, flushOutbox, isSyncable, queueOp, reconcileLinked, refreshCache, type CalendarConfig } from './googleCalendar'
import { setWriteBack } from './writeBack'

/** How often the calendar is looked at while the app is open. */
export const REFRESH_MS = 5 * 60_000

/**
 * Keeps blocks and Google Calendar in step while the app is open, when a calendar is connected: it sends your changes,
 * fetches Google's (on opening, when you come back to the app, when the connection returns, and every few minutes), and
 * gives the timeline the result. Renders nothing.
 */
export default function CalendarSync() {
  const settings = useSettings()
  const config = settings?.calendar
  const { workerUrl, secret, calendarId } = config ?? {}

  useEffect(() => {
    if (!workerUrl || !secret || !calendarId) {
      setWriteBack(null)
      setRefresher(null)
      resetCalendarState()
      return
    }
    const cfg: CalendarConfig = { workerUrl, secret, calendarId }
    const client = new CalendarClient(cfg)
    let running: Promise<void> | null = null
    let again = false

    const run = async () => {
      await flushOutbox(client)
      const { cache, stale } = await refreshCache(client, cfg, Date.now())
      if (!stale) await reconcileLinked(cache)
      setCalendarState({ blocks: cacheBlocks(cache), stale, connected: true, fetchedAt: cache.fetchedAt })
    }
    // one run at a time; a request that arrives during a run asks for one more afterwards
    const refresh = () => {
      if (running) {
        again = true
        return running
      }
      running = run()
        .catch(() => undefined)
        .finally(async () => {
          running = null
          if (again) {
            again = false
            await refresh()
          }
        })
      return running
    }

    setCalendarState({ connected: true })
    setRefresher(refresh)
    setWriteBack({
      changed: (id) => {
        queueOp({ op: 'upsert', blockId: id })
        void refresh()
      },
      deleted: (b) => {
        if (b.externalId && isSyncable(b)) queueOp({ op: 'delete', externalId: b.externalId })
        void refresh()
      },
    })
    void refresh()
    const onVisible = () => document.visibilityState === 'visible' && void refresh()
    const onOnline = () => void refresh()
    document.addEventListener('visibilitychange', onVisible)
    window.addEventListener('online', onOnline)
    const timer = window.setInterval(() => void refresh(), REFRESH_MS)
    return () => {
      document.removeEventListener('visibilitychange', onVisible)
      window.removeEventListener('online', onOnline)
      window.clearInterval(timer)
      setWriteBack(null)
      setRefresher(null)
    }
  }, [workerUrl, secret, calendarId])

  return null
}

