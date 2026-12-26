export type Field = HTMLInputElement | HTMLTextAreaElement

/** Types into a field the way a real key would, so React sees the change. */
export function typeInto(el: Field, key: string) {
  // some kinds of field do not say where the cursor is: type at the end of those
  const from = el.selectionStart ?? el.value.length
  const to = el.selectionEnd ?? el.value.length
  const cut = key === 'Backspace' && from === to ? Math.max(0, from - 1) : from
  const add = key === 'Backspace' ? '' : key
  const next = el.value.slice(0, cut) + add + el.value.slice(to)
  const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
  Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(el, next)
  el.dispatchEvent(new Event('input', { bubbles: true }))
  try {
    el.setSelectionRange(cut + add.length, cut + add.length)
  } catch {
    /* number and email fields have no cursor to set */
  }
}
