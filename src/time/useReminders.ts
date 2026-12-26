import { useCallback, useEffect, useRef, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { getDevice } from '../lib/device'
import { SOFT_MS, alertSettings, allAlerts, dueAlerts, type Alert } from './alerts'
import { MINUTE } from './blocks'
import { playChime, speak } from './chime'
import type { Timeline } from './useTimeline'

const DAY = 86_400_000

/** Taps a reminder away on every screen. */
export const acknowledge = (id: string, now = Date.now()) => db.acks.put({ id, at: now })

/** The reminders tapped away lately: id to when. Null until loaded. */
export function useAcks(): Map<string, number> | null {
  const rows = useLiveQuery(() => db.acks.where('at').above(Date.now() - 2 * DAY).toArray(), [])
  return rows ? new Map(rows.map((a) => [a.id, a.at])) : null
}

/**
 * Brings up the reminder that matters most right now. An important one chimes, is read out, and does both again every few
 * minutes until it is tapped. A soft one chimes once and goes by itself.
 */
export function useReminders(timeline: Timeline | null, checkEveryMs = 10_000) {
  const acks = useAcks()
  const [active, setActive] = useState<Alert | null>(null)
  const heard = useRef(new Map<string, { first: number; last: number }>())
  const latest = useRef({ timeline, acks })
  useEffect(() => {
    latest.current = { timeline, acks }
  })

  const check = useCallback(() => {
    const { timeline: t, acks: a } = latest.current
    if (!t || !a) return
    const now = Date.now()
    const settings = alertSettings(t.data.settings.alerts)
    const due = dueAlerts(allAlerts(t, t.data.settings, a, now), now, settings, a).filter((x) => {
      const h = heard.current.get(x.id)
      if (x.level === 'full' || x.kind === 'idle' || !h || now - h.first < SOFT_MS) return true
      void acknowledge(x.id) // it had its moment
      return false
    })
    const top = due[0] ?? null
    setActive((was) => (was?.id === top?.id && was?.text === top?.text ? was : top))
    if (!top) return
    const h = heard.current.get(top.id)
    const again = top.level === 'full' && settings.repeatMin! > 0 && h && now - h.last >= settings.repeatMin! * MINUTE
    if (h && !again) return
    heard.current.set(top.id, { first: h?.first ?? now, last: now })
    const device = getDevice()
    if (!settings.sound || !device.sound) return
    playChime(device.volume)
    // the voice follows the chime
    if (top.level === 'full' && settings.voice !== false) setTimeout(() => speak(top.text.replace(/\bmin\b/g, 'minutes'), device.volume), 1200)
  }, [])

  // as soon as the day changes, not only on the next tick
  useEffect(() => {
    check()
  }, [check, timeline, acks])
  useEffect(() => {
    const timer = setInterval(check, checkEveryMs)
    return () => clearInterval(timer)
  }, [check, checkEveryMs])
  // reminders from days ago are no use to anyone
  useEffect(() => {
    void db.acks.where('at').below(Date.now() - 7 * DAY).delete()
  }, [])

  const dismiss = useCallback((id: string) => {
    setActive((was) => (was?.id === id ? null : was))
    window.speechSynthesis?.cancel()
    return acknowledge(id)
  }, [])
  return { active, dismiss }
}
