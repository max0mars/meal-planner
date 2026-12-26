import { useDevice } from '../lib/device'
import { clockLabel, type TimeFormat } from '../time/format'

const shift = (hhmm: string, minutes: number) => {
  const [h, m] = hhmm.split(':').map(Number)
  const t = (((h * 60 + m + minutes) % 1440) + 1440) % 1440
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

/** A time of day you can set with a finger: big steps either side. Where there is a real keyboard you can type it too. */
export default function TimeStepper({ value, onChange, format, label }: { value: string; onChange: (v: string) => void; format: TimeFormat; label: string }) {
  const { wall } = useDevice()
  const [h, m] = value.split(':').map(Number)
  const step = (minutes: number, text: string, name: string) => (
    <button type="button" className="btn-outline" aria-label={`${label}: ${name}`} onClick={() => onChange(shift(value, minutes))}>
      {text}
    </button>
  )
  return (
    <div className="time-stepper" role="group" aria-label={label}>
      {step(-60, '−1 h', 'an hour earlier')}
      {step(-15, '−15', '15 minutes earlier')}
      {wall ? <strong aria-live="polite">{clockLabel(new Date(2000, 0, 1, h, m).getTime(), format)}</strong> : <input className="input" type="time" aria-label={`${label} (type it)`} value={value} onChange={(e) => e.target.value && onChange(e.target.value)} />}
      {step(15, '+15', '15 minutes later')}
      {step(60, '+1 h', 'an hour later')}
    </div>
  )
}
