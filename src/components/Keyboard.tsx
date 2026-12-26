import { useEffect, useState } from 'react'
import { Delete, Keyboard as KeyboardIcon } from 'lucide-react'
import { useDevice } from '../lib/device'
import { typeInto, type Field } from '../lib/typeInto'

const ROWS = ['1234567890', 'qwertyuiop', "asdfghjkl'", 'zxcvbnm,.-']
const TEXT_TYPES = new Set(['text', 'search', 'email', 'number', 'url', 'tel', 'password', ''])

const isText = (el: EventTarget | null): el is Field =>
  (el instanceof HTMLTextAreaElement || (el instanceof HTMLInputElement && TEXT_TYPES.has(el.getAttribute('type') ?? ''))) && !el.readOnly && !el.disabled

/** A keyboard on the screen, for a wall screen with none. It comes up when a text field is tapped. */
export default function Keyboard() {
  const { wall } = useDevice()
  const [field, setField] = useState<Field | null>(null)
  const [shift, setShift] = useState(false)

  useEffect(() => {
    if (!wall) return
    const on = (e: FocusEvent) => {
      setField(isText(e.target) ? e.target : null)
      setShift(isText(e.target) && e.target.value === '' && e.target.getAttribute('type') !== 'email')
    }
    const off = () => setTimeout(() => !isText(document.activeElement) && setField(null), 0)
    document.addEventListener('focusin', on)
    document.addEventListener('focusout', off)
    return () => {
      document.removeEventListener('focusin', on)
      document.removeEventListener('focusout', off)
    }
  }, [wall])
  useEffect(() => {
    document.documentElement.classList.toggle('typing', !!field)
    field?.scrollIntoView?.({ block: 'center' })
    return () => document.documentElement.classList.remove('typing')
  }, [field])

  if (!wall || !field) return null
  const press = (key: string) => {
    typeInto(field, shift && key !== 'Backspace' ? key.toUpperCase() : key)
    setShift(false)
  }
  const enter = () => {
    if (field instanceof HTMLTextAreaElement) return press('\n')
    if (field.form) field.form.requestSubmit()
    field.blur()
  }
  const key = (k: string, label: React.ReactNode, act: () => void, cls = '') => (
    <button key={k} type="button" className={cls} aria-label={k} onClick={act}>
      {label}
    </button>
  )
  return (
    // keep the field focused while keys are tapped
    <div className="keyboard" role="group" aria-label="Keyboard" onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      {ROWS.map((row) => (
        <div key={row} className="keyboard-row">
          {[...row].map((c) => key(c, shift ? c.toUpperCase() : c, () => press(c)))}
        </div>
      ))}
      <div className="keyboard-row">
        {key('Shift', '⇧', () => setShift(!shift), shift ? 'wide on' : 'wide')}
        {key('@', '@', () => press('@'))}
        {key('Space', 'space', () => press(' '), 'space')}
        {key('Backspace', <Delete size={24} aria-hidden />, () => press('Backspace'), 'wide')}
        {key('Enter', 'Done', enter, 'wide enter')}
        {key('Hide keyboard', <KeyboardIcon size={24} aria-hidden />, () => field.blur())}
      </div>
    </div>
  )
}
