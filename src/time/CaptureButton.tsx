import { useEffect, useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { Lightbulb } from 'lucide-react'
import Sheet from '../components/Sheet'
import { addInboxItem } from './inbox'

/**
 * A button on every screen for a stray thought. One field, no category: Enter saves and closes. What you capture waits in
 * the inbox and shows up when you plan.
 */
export default function CaptureButton() {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState('')
  const [saved, setSaved] = useState<{ undo: () => Promise<void> } | null>(null)
  const field = useId()

  // the "Captured" note goes by itself
  useEffect(() => {
    if (!saved) return
    const timer = window.setTimeout(() => setSaved(null), 6000)
    return () => window.clearTimeout(timer)
  }, [saved])

  const save = async () => {
    const edit = await addInboxItem(text)
    setText('')
    setOpen(false)
    if (edit) setSaved(edit)
  }

  return (
    <>
      {saved && (
        <p className="capture-toast" role="status">
          <span>Captured.</span>
          <button
            type="button"
            className="btn-quiet"
            onClick={async () => {
              await saved.undo()
              setSaved(null)
            }}
          >
            Undo
          </button>
        </p>
      )}
      <button type="button" className="capture-btn" aria-label="Capture a thought" onClick={() => setOpen(true)}>
        <Lightbulb size={24} aria-hidden />
      </button>
      {open && (
        <Sheet
          title="Capture a thought"
          onClose={() => setOpen(false)}
          actions={
            <>
              <button type="button" className="btn-primary" onClick={save} disabled={!text.trim()}>
                Save
              </button>
              <Link to="/inbox" className="btn-quiet" onClick={() => setOpen(false)}>
                Open inbox
              </Link>
            </>
          }
        >
          <form
            onSubmit={(e) => {
              e.preventDefault()
              save()
            }}
          >
            <div className="field">
              <label htmlFor={field}>What is on your mind?</label>
              <input id={field} className="input" value={text} onChange={(e) => setText(e.target.value)} autoFocus autoComplete="off" placeholder="Anything. You can sort it later." />
            </div>
          </form>
        </Sheet>
      )}
    </>
  )
}
