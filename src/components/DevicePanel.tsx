import { setDevice, useDevice } from '../lib/device'
import { playChime, speak, unlockAudio } from '../time/chime'

const VOLUMES = [
  { v: 0.3, label: 'Quiet' },
  { v: 0.6, label: 'Medium' },
  { v: 0.8, label: 'Loud' },
  { v: 1, label: 'Loudest' },
]

/** Settings for this one device. They don't sync. */
export default function DevicePanel() {
  const d = useDevice()
  return (
    <>
      <div className="block-head">
        <h2>This device</h2>
        <p>These stay on this device only.</p>
      </div>
      <label className="check">
        <input type="checkbox" checked={d.wall} onChange={(e) => setDevice({ wall: e.target.checked })} /> This is a wall screen
      </label>
      <p className="hint">Keeps the screen on, goes back to Today when left alone, fills the screen for important reminders, and has its own keyboard.</p>
      <label className="check">
        <input type="checkbox" checked={d.sound} onChange={(e) => setDevice({ sound: e.target.checked })} /> Reminders make a sound here
      </label>
      {d.sound && (
        <div className="filters" role="group" aria-label="Volume">
          {VOLUMES.map(({ v, label }) => (
            <button key={v} type="button" className={d.volume === v ? 'on' : ''} aria-pressed={d.volume === v} onClick={() => setDevice({ volume: v })}>
              {label}
            </button>
          ))}
          <button
            type="button"
            onClick={async () => {
              await unlockAudio()
              playChime(d.volume)
              setTimeout(() => speak('This is how reminders sound.', d.volume), 1200)
            }}
          >
            Try it
          </button>
        </div>
      )}
    </>
  )
}
