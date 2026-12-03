import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { formatTime, fromMinutes, toMinutes, type TimeFormat } from '../lib/times'

/** Every half hour of the day, as "HH:MM". */
const HALF_HOURS = Array.from({ length: 48 }, (_, i) => fromMinutes(i * 30))
/** How many times the menu shows at once. It scrolls for the rest of the day. */
const VISIBLE = 5
const SIDE = Math.floor(VISIBLE / 2)

/**
 * A time you tap to change. It looks like plain text until you tap it, then opens a menu that shows five times at once and
 * scrolls to the rest of the day. It opens with the current time in the middle; spacer rows at each end let the first and
 * last times be centred too. A time that is not on the half hour (set elsewhere in 5 minute steps) is added so it still shows.
 */
export default function TimeSelect({ label, value, format, className = '', onChange }: { label: string; value: string; format?: TimeFormat; className?: string; onChange: (hhmm: string) => void }) {
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLSpanElement>(null)
  const menu = useRef<HTMLSpanElement>(null)
  const options = HALF_HOURS.includes(value) ? HALF_HOURS : [...HALF_HOURS, value].sort((a, b) => toMinutes(a) - toMinutes(b))
  const spacers = Array.from({ length: SIDE }, (_, k) => `spacer-${k}`)

  // Open with the current time in the middle of the visible rows.
  useLayoutEffect(() => {
    const list = menu.current
    const chosen = list?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (list && chosen) list.scrollTop = chosen.offsetTop + chosen.offsetHeight / 2 - list.clientHeight / 2
  }, [open])

  useEffect(() => {
    if (!open) return
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return
      if (e.type === 'pointerdown' && wrap.current?.contains(e.target as Node)) return
      setOpen(false)
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', close)
    }
  }, [open])

  const pick = (t: string) => {
    setOpen(false)
    if (t !== value) onChange(t)
  }

  return (
    <span className="time-wrap" ref={wrap}>
      <button
        type="button"
        className={`time-select ${className}`}
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {formatTime(value, format)}
      </button>
      {open && (
        <span className="time-menu" role="listbox" aria-label={label} ref={menu}>
          {spacers.map((k) => (
            <span key={k} className="time-menu-blank" aria-hidden />
          ))}
          {options.map((t) => (
            <button
              key={t}
              type="button"
              role="option"
              aria-selected={t === value}
              className={t === value ? 'on' : undefined}
              onClick={() => pick(t)}
            >
              {formatTime(t, format)}
            </button>
          ))}
          {spacers.map((k) => (
            <span key={`end-${k}`} className="time-menu-blank" aria-hidden />
          ))}
        </span>
      )}
    </span>
  )
}
