import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { UndoNote } from '../components/Sheet'
import Sheet from '../components/Sheet'
import { db } from '../db'
import { useSettings } from '../lib/useKitchenData'
import { clockLabel } from '../time/format'
import { dropInboxItem, laterInboxItem, placeInboxItem, reopenInboxItem } from '../time/inbox'
import type { InboxItem } from '../time/types'

const DURATIONS = [15, 30, 45, 60, 90]

/** Everything you have captured. Nothing here is overdue: "Later" is a place to put things, and there are no counts in red. */
export default function Inbox() {
  const settings = useSettings()
  const items = useLiveQuery(() => db.inbox.where('status').equals('open').toArray(), [])
  const [note, setNote] = useState<{ text: string; undo: () => Promise<void> } | null>(null)
  const [placing, setPlacing] = useState<InboxItem | null>(null)
  const [minutes, setMinutes] = useState(30)
  if (!items || !settings) return <p className="muted">Loading…</p>

  const sorted = [...items].sort((a, b) => a.createdAt - b.createdAt)
  const now = sorted.filter((i) => !i.later)
  const later = sorted.filter((i) => i.later)

  const run = async (text: string, action: Promise<{ undo: () => Promise<void> } | undefined>) => {
    const edit = await action
    setNote(edit ? { text, undo: edit.undo } : null)
  }
  const place = async () => {
    if (!placing) return
    const item = placing
    setPlacing(null)
    const placed = await placeInboxItem(item, minutes)
    setNote(
      placed
        ? { text: `Added to ${placed.tomorrow ? 'tomorrow' : 'today'} at ${clockLabel(placed.start, settings.timeFormat)}.`, undo: placed.undo }
        : { text: 'There was no room in the next two days. It is still in your inbox.', undo: async () => {} },
    )
  }

  const row = (i: InboxItem, isLater: boolean) => (
    <li key={i.id} className="inbox-item">
      <span className="inbox-text">{i.text}</span>
      <span className="eat-actions">
        <button type="button" className="btn-outline" onClick={() => setPlacing(i)} aria-label={`Add to my day: ${i.text}`}>
          Add to my day
        </button>
        {isLater ? (
          <button type="button" className="btn-quiet" onClick={() => run('Back in the list.', reopenInboxItem(i.id))} aria-label={`Not later: ${i.text}`}>
            Not later
          </button>
        ) : (
          <button type="button" className="btn-quiet" onClick={() => run('Kept for later.', laterInboxItem(i.id))} aria-label={`Later: ${i.text}`}>
            Later
          </button>
        )}
        <button type="button" className="btn-quiet" onClick={() => run('Dropped.', dropInboxItem(i.id))} aria-label={`Drop: ${i.text}`}>
          Drop
        </button>
      </span>
    </li>
  )

  return (
    <section>
      <header className="page-head">
        <Link to="/now" className="back">
          Now
        </Link>
        <h1>Inbox</h1>
        <p className="lede">Anything you captured. Put it in your day, keep it for later, or let it go.</p>
      </header>
      {note && (
        <UndoNote
          text={note.text}
          onUndo={async () => {
            await note.undo()
            setNote(null)
          }}
        />
      )}
      {items.length === 0 && <p className="empty">Nothing here. Use the light bulb button on any screen to capture a thought.</p>}
      {now.length > 0 && <ul className="inbox-list">{now.map((i) => row(i, false))}</ul>}
      {later.length > 0 && (
        <>
          <h2 className="group-title">Later</h2>
          <ul className="inbox-list">{later.map((i) => row(i, true))}</ul>
        </>
      )}
      {placing && (
        <Sheet
          title="Add to my day"
          onClose={() => setPlacing(null)}
          actions={
            <button type="button" className="btn-primary" onClick={place}>
              Add to my day
            </button>
          }
        >
          <p>{placing.text}</p>
          <div className="filters" role="group" aria-label="How long">
            {DURATIONS.map((m) => (
              <button key={m} type="button" className={m === minutes ? 'on' : ''} aria-pressed={m === minutes} onClick={() => setMinutes(m)}>
                {m} min
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </section>
  )
}
