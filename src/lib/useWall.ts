import { useEffect } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { alertSettings, inQuietHours } from '../time/alerts'
import { audioReady, unlockAudio } from '../time/chime'
import { refreshCalendar } from '../time/calendarStore'
import { useDevice } from './device'
import { useSettings } from './useKitchenData'

/** Untouched for this long, a wall screen goes back to Today. */
const HOME_AFTER = 3 * 60_000
/** A touch in the dark hours brightens the screen for this long. */
const BRIGHT_FOR = 60_000

/** What keeps a screen on the wall going with nobody looking after it. Does nothing on other devices. */
export function useWall() {
  const { wall } = useDevice()
  const settings = useSettings()
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const { dimFrom, dimTo } = alertSettings(settings?.alerts)

  // browsers keep sound locked until the first touch, on any device
  useEffect(() => {
    const unlock = () => {
      if (!audioReady()) void unlockAudio()
    }
    window.addEventListener('pointerdown', unlock)
    return () => window.removeEventListener('pointerdown', unlock)
  }, [])

  useEffect(() => {
    document.documentElement.classList.toggle('wall', wall)
  }, [wall])

  // keep the screen on, where the browser allows it, and again after the tab comes back
  useEffect(() => {
    if (!wall) return
    let lock: { release: () => Promise<void> } | null = null
    let cancelled = false
    const request = async () => {
      try {
        const next = await navigator.wakeLock?.request('screen')
        if (cancelled) await next?.release()
        else lock = next ?? null
      } catch {
        /* not allowed here: the system setting in docs/pi-kiosk.md does the same job */
      }
    }
    void request()
    const back = () => {
      if (document.visibilityState !== 'visible') return
      void request()
      void refreshCalendar()
    }
    const online = () => void refreshCalendar()
    document.addEventListener('visibilitychange', back)
    window.addEventListener('online', online)
    return () => {
      cancelled = true
      document.removeEventListener('visibilitychange', back)
      window.removeEventListener('online', online)
      void lock?.release()
    }
  }, [wall])

  // it never navigates by itself, so look for a new version every hour and reload into it
  useEffect(() => {
    const sw = navigator.serviceWorker
    if (!wall || !sw) return
    const had = !!sw.controller
    const reload = () => had && window.location.reload()
    sw.addEventListener('controllerchange', reload)
    const timer = setInterval(() => void sw.getRegistration().then((r) => r?.update()), 60 * 60_000)
    return () => {
      sw.removeEventListener('controllerchange', reload)
      clearInterval(timer)
    }
  }, [wall])

  // back to Today when left alone, but never in the middle of cooking or shopping
  useEffect(() => {
    if (!wall || pathname === '/today' || pathname === '/shop' || pathname.endsWith('/cook')) return
    let timer = setTimeout(() => navigate('/today'), HOME_AFTER)
    const touched = () => {
      clearTimeout(timer)
      timer = setTimeout(() => navigate('/today'), HOME_AFTER)
    }
    window.addEventListener('pointerdown', touched)
    return () => {
      clearTimeout(timer)
      window.removeEventListener('pointerdown', touched)
    }
  }, [wall, pathname, navigate])

  // dark hours, and a shift of a few pixels each minute so nothing burns in
  useEffect(() => {
    if (!wall) return
    const root = document.documentElement
    let brightUntil = 0
    const tick = () => {
      root.classList.toggle('dim', Date.now() > brightUntil && inQuietHours(Date.now(), dimFrom, dimTo))
      root.style.setProperty('--shift', `${Math.floor(Date.now() / 60_000) % 6}px`)
    }
    const touched = () => {
      brightUntil = Date.now() + BRIGHT_FOR
      tick()
    }
    tick()
    const timer = setInterval(tick, 15_000)
    window.addEventListener('pointerdown', touched)
    return () => {
      clearInterval(timer)
      window.removeEventListener('pointerdown', touched)
      root.classList.remove('dim')
    }
  }, [wall, dimFrom, dimTo])
}
