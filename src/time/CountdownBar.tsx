import { endOf } from './blocks'
import { minutesLabel } from './format'
import type { TimeBlock } from './types'

/**
 * The time left in a block as a bar that shrinks, with the minutes in words. A block that has run over shows an empty bar
 * and calm words, never an alarm. Reused by the wall display.
 */
export default function CountdownBar({ block, now, label = true }: { block: Pick<TimeBlock, 'start' | 'durationMin'>; now: number; label?: boolean }) {
  const total = block.durationMin * 60_000
  const left = endOf(block) - now
  const fraction = total > 0 ? Math.min(1, Math.max(0, left / total)) : 0
  const text = minutesLabel(left)
  return (
    <div className={`countdown${left < 0 ? ' over' : ''}`}>
      <div className="countdown-track" role="progressbar" aria-label="Time left" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(fraction * 100)} aria-valuetext={text}>
        <div className="countdown-fill" style={{ width: `${fraction * 100}%` }} />
      </div>
      {label && <p className="countdown-label">{text}</p>}
    </div>
  )
}
