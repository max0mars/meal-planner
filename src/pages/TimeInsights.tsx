import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'
import { insights, MIN_SAMPLES } from '../time/durations'

/** How long things really take, next to what you estimated. Plain numbers, no scores. */
export default function TimeInsights() {
  const blocks = useLiveQuery(() => db.blocks.orderBy('start').reverse().limit(500).toArray(), [])
  if (!blocks) return <p className="muted">Loading…</p>
  const rows = insights(blocks)
  return (
    <section>
      <header className="page-head">
        <Link to="/settings" className="back">
          Settings
        </Link>
        <h1>How long things take</h1>
      </header>
      <p className="hint">Press Start and Done on the Now card and the real time is kept. After {MIN_SAMPLES} times, planning suggests your usual time.</p>
      {rows.length === 0 ? (
        <p className="muted">Nothing recorded yet.</p>
      ) : (
        <table className="insights">
          <thead>
            <tr>
              <th scope="col">Task</th>
            <th scope="col">You planned</th>
            <th scope="col">Usually takes</th>
              <th scope="col">Times</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.title}>
                <th scope="row">{r.title}</th>
                <td>{r.estimateMin} min</td>
                <td>{r.usualMin} min</td>
                <td>{r.samples}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
