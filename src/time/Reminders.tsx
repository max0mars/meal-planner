import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, Check, Play } from 'lucide-react'
import MealSheet, { MealButtons } from '../components/MealSheet'
import { UndoNote } from '../components/Sheet'
import { useDevice } from '../lib/device'
import { todayIso } from '../lib/pantry'
import type { PlannedMeal } from '../lib/usualWeek'
import type { Alert } from './alerts'
import { addBlock } from './blockEdit'
import type { Run } from './ItemSheet'
import { usePlanSources } from './planSources'
import { extendItem, finishItem, startItem } from './taskEdit'
import { useReminders } from './useReminders'
import { useNow, useTimeline, type Timeline } from './useTimeline'

/** Reminders, on every screen of the app. On a wall screen an important one fills it; anywhere else it is a bar at the top. */
export default function Reminders() {
  const today = todayIso(new Date(useNow()))
  const timeline = useTimeline(today)
  const { active, dismiss } = useReminders(timeline)
  const { wall } = useDevice()
  const [note, setNote] = useState<{ text: string; undo: () => Promise<unknown> } | null>(null)
  const [swapping, setSwapping] = useState<PlannedMeal | null>(null)

  const run: Run = async (text, action) => {
    const edit = await action
    if (!edit) return
    const mine = { text, undo: edit.undo }
    setNote(mine)
    setTimeout(() => setNote((n) => (n === mine ? null : n)), 8000)
  }

  return (
    <>
      {active && timeline && (
        <div className={`reminder ${active.level}${wall && active.level === 'full' ? ' fill' : ''}`} role="alert" aria-label="Reminder">
          <p className="reminder-text">
            <Bell size={24} aria-hidden /> {active.text}
          </p>
          <Answers alert={active} timeline={timeline} run={run} onSwap={setSwapping} dismiss={() => void dismiss(active.id)} />
        </div>
      )}
      {note && (
        <div className="reminder-note">
          <UndoNote
            text={note.text}
            onUndo={async () => {
              await note.undo()
              setNote(null)
            }}
          />
        </div>
      )}
      {swapping && timeline && <MealSheet meal={swapping} usual={timeline.data.usual} onClose={() => setSwapping(null)} run={run} />}
    </>
  )
}

function Answers({ alert, timeline, run, onSwap, dismiss }: { alert: Alert; timeline: Timeline; run: Run; onSwap: (m: PlannedMeal) => void; dismiss: () => void }) {
  const navigate = useNavigate()
  const block = timeline.blocks.find((b) => b.id === alert.blockId)
  const meal = block?.mealKey ? timeline.meals.find((m) => m.id === block.mealKey) : undefined
  const gotIt = (primary: boolean) => (
    <button type="button" className={primary ? 'btn-primary' : 'btn-outline'} onClick={dismiss}>
      Got it
    </button>
  )
  const go = (text: string, to: string) => (
    <div className="big-actions">
      <button type="button" className="btn-primary" onClick={() => { dismiss(); navigate(to) }}>
        {text}
      </button>
      <button type="button" className="btn-outline" onClick={dismiss}>
        Not now
      </button>
    </div>
  )
  if (alert.kind === 'idle') return <WhatNow timeline={timeline} run={run} dismiss={dismiss} />
  if (alert.kind === 'night') return go('Look at tomorrow', '/check')
  if (alert.kind === 'week') return go('Plan the week', '/week?next=1')
  if (meal && timeline.now >= meal.at) return <MealButtons meal={meal} run={run} onSwap={() => onSwap(meal)} onAny={dismiss} />
  if (alert.kind === 'end' && block && block.actualStart != null && alert.id.includes(':end:0:')) {
    return (
      <div className="big-actions">
        <button type="button" className="btn-primary" onClick={() => { run(`${block.title} is done.`, finishItem(block)); dismiss() }}>
          <Check size={20} aria-hidden /> Done
        </button>
        <button type="button" className="btn-outline" onClick={() => { run('15 more minutes.', extendItem(block, 15)); dismiss() }}>
          15 more minutes
        </button>
      </div>
    )
  }
  if (block?.batchId) return go('Start cooking', block.href!)
  if (block && alert.kind === 'start' && (block.source === 'local' || block.loose) && timeline.now >= block.start) {
    return (
      <div className="big-actions">
        <button type="button" className="btn-primary" onClick={() => { run(`Started ${block.title}.`, startItem(block)); dismiss() }}>
          <Play size={20} aria-hidden /> Start
        </button>
        {gotIt(false)}
      </div>
    )
  }
  return <div className="big-actions">{gotIt(true)}</div>
}

/** Time slips by when nothing is started. One tap says what you are doing, and rest counts. */
function WhatNow({ timeline, run, dismiss }: { timeline: Timeline; run: Run; dismiss: () => void }) {
  const sources = usePlanSources(timeline.date)
  const waiting = timeline.blocks.filter((b) => b.loose && !b.batchId).slice(0, 3)
  const recent = (sources?.find((s) => s.id === 'recent')?.items ?? []).filter((i) => !waiting.some((b) => b.title === i.title)).slice(0, 3)
  const begin = (title: string, durationMin: number, kind: 'task' | 'free' = 'task') => {
    const now = Date.now()
    run(kind === 'free' ? 'Enjoy the rest.' : `Started ${title}.`, addBlock({ title, start: now, durationMin, kind, actualStart: now, auto: true }))
    dismiss()
  }
  return (
    <div className="task-tiles" role="group" aria-label="What are you doing now?">
      {waiting.map((b) => (
        <button key={b.id} type="button" onClick={() => { run(`Started ${b.title}.`, startItem(b)); dismiss() }}>
          {b.title}
        </button>
      ))}
      {recent.map((i) => (
        <button key={i.key} type="button" onClick={() => begin(i.title, i.durationMin)}>
          {i.title}
        </button>
      ))}
      <button type="button" onClick={() => begin('Resting', 30, 'free')}>
        Resting
      </button>
      <button type="button" onClick={dismiss}>
        Something else
      </button>
    </div>
  )
}

