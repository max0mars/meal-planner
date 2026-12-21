import type { TimeBlock } from './types'

/**
 * Tells whoever keeps blocks in step with the calendar that a block changed. Nothing is installed unless Google Calendar is
 * connected, so editing blocks never depends on it.
 */
export interface WriteBack {
  /** A block was added or changed (or an edit was undone). */
  changed(id: string): void
  /** A block was removed. It is passed in full because the row is gone. */
  deleted(block: TimeBlock): void
}

let handler: WriteBack | null = null

export const setWriteBack = (h: WriteBack | null) => {
  handler = h
}
export const blockChanged = (id: string) => handler?.changed(id)
export const blockDeleted = (block: TimeBlock) => handler?.deleted(block)
