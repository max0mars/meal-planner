import { useId, useState } from 'react'
import Sheet from '../components/Sheet'
import { addBlock, type Edit } from './blockEdit'

const DURATIONS = [15, 30, 45, 60, 90]

/** "Start something now": a name and how long, and it is on the timeline from this minute. */
export default function StartSheet({ initialTitle = '', initialMinutes = 30, onClose, onStarted }: { initialTitle?: string; initialMinutes?: number; onClose: () => void; onStarted: (title: string, edit: Edit) => void }) {
  const [title, setTitle] = useState(initialTitle)
  const [minutes, setMinutes] = useState(initialMinutes)
  const field = useId()
  const start = async () => {
    const name = title.trim() || 'Something'
    const now = Date.now()
    const edit = await addBlock({ title: name, start: now, durationMin: minutes, actualStart: now })
    onStarted(name, edit)
    onClose()
  }
  return (
    <Sheet
      title="Start something now"
      onClose={onClose}
      actions={
        <button type="button" className="btn-primary" onClick={start}>
          Start now
        </button>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault()
          start()
        }}
      >
        <div className="field">
          <label htmlFor={field}>What are you doing?</label>
          <input id={field} className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Emails, laundry, a walk…" autoComplete="off" />
        </div>
        <div className="filters" role="group" aria-label="How long">
          {DURATIONS.map((m) => (
            <button key={m} type="button" className={m === minutes ? 'on' : ''} aria-pressed={m === minutes} onClick={() => setMinutes(m)}>
              {m} min
            </button>
          ))}
        </div>
      </form>
    </Sheet>
  )
}
