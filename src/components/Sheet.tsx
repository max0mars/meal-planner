import { useId, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useSheetFocus } from './useSheetFocus'

/** A full-screen sheet over the current screen, with a title and a close button. Escape closes it. */
export default function Sheet({ title, onClose, children, actions }: { title: string; onClose: () => void; children: ReactNode; actions?: ReactNode }) {
  useSheetFocus()
  const id = useId()
  return (
    <div className="sheet" role="dialog" aria-modal="true" aria-labelledby={id} onKeyDown={(e) => e.key === 'Escape' && onClose()}>
      <div className="sheet-body">
        <div className="sheet-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close" onClick={onClose} autoFocus>
            <X size={24} aria-hidden />
          </button>
        </div>
        {children}
        {actions && <div className="sheet-actions">{actions}</div>}
      </div>
    </div>
  )
}

/** The "Logged ___ · Undo" note at the top of a screen, after something you can take back. */
export function UndoNote({ text, onUndo }: { text: string; onUndo?: () => void }) {
  return (
    <p className="added undo-bar" role="status" key={text}>
      <span>{text}</span>
      {onUndo && (
        <button type="button" className="btn-quiet" onClick={onUndo}>
          Undo
        </button>
      )}
    </p>
  )
}
