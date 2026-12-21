import { useCallback, useEffect, useRef, useState } from 'react'
import type { AlertSettings } from '../types'
import { dueAlerts, type Alert } from './alerts'
import { playChime } from './chime'
import type { TimeBlock } from './types'

/**
 * Watches the clock and brings up each warning once. The latest one waits on screen until it is acknowledged;
 * the chime plays when it first appears, if sound is on and unlocked.
 */
export function useAlerts(blocks: TimeBlock[] | undefined, settings: AlertSettings, format: '12h' | '24h' = '12h', checkEveryMs = 15_000) {
  const [active, setActive] = useState<Alert | null>(null)
  const shown = useRef(new Set<string>())
  const latest = useRef({ blocks, settings, format })
  useEffect(() => {
    latest.current = { blocks, settings, format }
  })

  const check = useCallback(() => {
    const { blocks: bs, settings: st, format: f } = latest.current
    if (!bs) return
    const fresh = dueAlerts(bs, Date.now(), st, f).filter((a) => !shown.current.has(a.id))
    if (!fresh.length) return
    fresh.forEach((a) => shown.current.add(a.id))
    // several due at once is one message
    setActive(fresh[fresh.length - 1])
    if (st.sound) playChime()
  }, [])

  // as soon as the day's blocks arrive or change, not only on the next tick
  useEffect(() => {
    check()
  }, [check, blocks, settings])

  useEffect(() => {
    const timer = setInterval(check, checkEveryMs)
    return () => clearInterval(timer)
  }, [check, checkEveryMs])

  const acknowledge = useCallback(() => setActive(null), [])
  return { active, acknowledge }
}
