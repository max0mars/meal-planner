import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useLiveQuery } from 'dexie-react-hooks'
import { ChefHat, X } from 'lucide-react'
import MealPicker from '../components/MealPicker'
import Sheet, { UndoNote } from '../components/Sheet'
import { db } from '../db'
import { DEFAULT_KEEPS_DAYS } from '../lib/batch'
import { SLOT_ORDER } from '../lib/plan'
import { suggestBases } from '../lib/suggest'
import { useKitchen, type KitchenState } from '../lib/useKitchen'
import { SLOT_LABEL, choiceLabel, starterWeek, usualId } from '../lib/usualWeek'
import { setWeeklyBatch } from '../lib/weeklyBatch'
import { PART_LABEL } from '../time/schedule'
import { DAY_PARTS, type DayPart } from '../time/types'
import type { MealChoice, MealSlot, UsualMeal } from '../types'

const DAYS = [1, 2, 3, 4, 5, 6, 0]
const DAY_NAME = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const MAX_BACKUPS = 2

/** The usual week of meals. Set once, and it repeats. */
export default function Meals() {
  const k = useKitchen()
  const usual = useLiveQuery(() => db.usualMeals.toArray(), [])
  const [note, setNote] = useState<{ text: string; undo: () => Promise<unknown> } | null>(null)
  const [editing, setEditing] = useState<{ day: number; slot: MealSlot } | null>(null)
  const [batch, setBatch] = useState(false)
  if (!k || !usual) return <p className="muted">Loading…</p>

  const slots = SLOT_ORDER.filter((s) => (k.settings.planSlots ?? ['lunch', 'dinner']).includes(s))
  const weekly = k.settings.weeklyBatch
  const ctx = { recipes: k.resolved, weekly }
  const byId = new Map(usual.map((u) => [u.id, u]))

  const start = async () => {
    const before = await db.usualMeals.toArray()
    const old = k.settings.weeklyBatch
    const pick = suggestBases({ portions: [], recipes: k.eatable.filter((r) => r.freezes && (r.effort ?? 2) === 1 && k.remixesOf(r.id).length > 1 && r.category !== 'Breakfast'), pantry: [], byId: k.byId, today: k.today }, 1)[0]
    const plates = k.eatable.filter((r) => r.role === 'plate').sort((a, b) => Number(b.rating === 'like') - Number(a.rating === 'like') || a.title.localeCompare(b.title))
    const rows = starterWeek(slots, plates)
    await db.usualMeals.bulkPut(pick ? rows : rows.map((r) => (r.choice.kind === 'batch' ? { ...r, choice: r.backups[0] ?? { kind: 'flexible' as const } } : r)))
    if (pick && !old) await setWeeklyBatch({ recipeId: pick.recipe.id, day: 0, part: 'afternoon' }, k.today, k.settings.mealTimes)
    setNote({
      text: 'Here is a week to start from. Change anything you like.',
      undo: async () => {
        await db.usualMeals.clear()
        await db.usualMeals.bulkPut(before)
        await setWeeklyBatch(old, k.today, k.settings.mealTimes)
      },
    })
  }

  const toggleSlot = (s: MealSlot) => db.settings.update('settings', { planSlots: slots.includes(s) ? slots.filter((x) => x !== s) : SLOT_ORDER.filter((x) => x === s || slots.includes(x)) })
  const removeSlot = async (s: MealSlot) => {
    if (slots.includes(s)) await db.usualMeals.bulkDelete(DAYS.map((d) => usualId(d, s)))
    await toggleSlot(s)
  }

  return (
    <section>
      <header className="page-head">
        <h1>Usual week</h1>
        <p className="lede">The same meals every week. Swap one on the day whenever you like, and this stays as it is.</p>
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

      <div className="field">
        <span className="legend">Meals to plan</span>
        <div className="filters" role="group" aria-label="Meals to plan">
          {SLOT_ORDER.map((s) => (
            <button key={s} type="button" className={slots.includes(s) ? 'on' : ''} aria-pressed={slots.includes(s)} onClick={() => removeSlot(s)}>
              {SLOT_LABEL[s]}
            </button>
          ))}
        </div>
      </div>

      {usual.length === 0 ? (
        <div className="empty-now">
          <p>Nothing set up yet. The app can suggest a whole low-effort week, and you change what you don&apos;t like.</p>
          <span className="eat-actions">
            <button type="button" className="btn-primary" onClick={start}>
              Suggest a week
            </button>
          </span>
        </div>
      ) : (
        <>
          <div className="batch-card" role="group" aria-label="Weekly batch cook">
            <span className="eat-kind">Weekly batch cook</span>
            {weekly ? (
              <>
                <span className="eat-title">{k.resolved.get(weekly.recipeId)?.title ?? 'A recipe that is gone'}</span>
                <span className="r-nums">
                  <span>
                    {DAY_NAME[weekly.day]} {weekly.part}
                  </span>
                  <span>{k.resolved.get(weekly.recipeId)?.activeMinutes ?? k.resolved.get(weekly.recipeId)?.estMinutes} min hands-on</span>
                </span>
              </>
            ) : (
              <span>Cook once, and most of the week is just reheating.</span>
            )}
            <span className="eat-actions">
              <button type="button" className="btn-outline" onClick={() => setBatch(true)}>
                <ChefHat size={20} aria-hidden /> {weekly ? 'Change the batch' : 'Choose a batch'}
              </button>
              <Link to="/shop?tier=week" className="btn-outline">
                Shopping list
              </Link>
            </span>
          </div>

          <div className="usual-grid">
            {DAYS.map((d) => (
              <section key={d} aria-label={DAY_NAME[d]}>
                <h2 className="group-title">{DAY_NAME[d]}</h2>
                <ul className="day-list">
                  {slots.map((s) => {
                    const u = byId.get(usualId(d, s))
                    return (
                      <li key={s}>
                        <button type="button" className="day-row meal" onClick={() => setEditing({ day: d, slot: s })}>
                          <span className="day-what">
                            <span className="hint">{SLOT_LABEL[s]}</span>
                            <span>{u ? choiceLabel(u.choice, ctx) : 'Not planned'}</span>
                            {u && u.backups.length > 0 && <span className="hint">or {u.backups.map((b) => choiceLabel(b, ctx)).join(', or ')}</span>}
                          </span>
                        </button>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ))}
          </div>
        </>
      )}

      {editing && <UsualSheet k={k} day={editing.day} slot={editing.slot} usual={byId.get(usualId(editing.day, editing.slot))} onClose={() => setEditing(null)} />}
      {batch && <BatchSheet k={k} onClose={() => setBatch(false)} />}
    </section>
  )
}

/** One meal of the usual week: what it is, and up to two easier things for when that does not work out. */
function UsualSheet({ k, day, slot, usual, onClose }: { k: KitchenState; day: number; slot: MealSlot; usual?: UsualMeal; onClose: () => void }) {
  const [what, setWhat] = useState<'usual' | 'backup'>('usual')
  const [every, setEvery] = useState(false)
  const ctx = { recipes: k.resolved, weekly: k.settings.weeklyBatch }
  const id = usualId(day, slot)
  const backups = usual?.backups ?? []
  const pick = async (c: MealChoice) => {
    if (what === 'backup') {
      if (usual) await db.usualMeals.update(id, { backups: [...backups.filter((b) => JSON.stringify(b) !== JSON.stringify(c)), c].slice(-MAX_BACKUPS) })
      return setWhat('usual')
    }
    for (const d of every ? DAYS : [day]) {
      const had = await db.usualMeals.get(usualId(d, slot))
      await db.usualMeals.put({ backups: [], ...had, id: usualId(d, slot), choice: c })
    }
    onClose()
  }
  return (
    <Sheet title={`${DAY_NAME[day]} ${SLOT_LABEL[slot].toLowerCase()}`} onClose={onClose}>
      {usual && (
        <div className="field">
          <p className="lede">
            Usually <strong>{choiceLabel(usual.choice, ctx)}</strong>
          </p>
          <span className="legend">Backups</span>
          <div className="filters" role="group" aria-label="Backups now">
            {backups.map((b, i) => (
              <button key={i} type="button" aria-label={`Remove backup ${choiceLabel(b, ctx)}`} onClick={() => db.usualMeals.update(id, { backups: backups.filter((_, j) => j !== i) })}>
                {choiceLabel(b, ctx)} <X size={16} aria-hidden />
              </button>
            ))}
            {backups.length === 0 && <span className="hint">None yet.</span>}
          </div>
          <div className="eat-actions">
            <button type="button" className={what === 'backup' ? 'btn-primary' : 'btn-outline'} aria-pressed={what === 'backup'} onClick={() => setWhat(what === 'backup' ? 'usual' : 'backup')}>
              {what === 'backup' ? 'Now tap a backup below' : 'Add a backup'}
            </button>
            <button type="button" className="btn-quiet" onClick={async () => { await db.usualMeals.delete(id); onClose() }}>
              Don&apos;t plan this meal
            </button>
          </div>
        </div>
      )}
      {what === 'usual' && (
        <>
          <h3>{usual ? 'Change it to' : 'What is it?'}</h3>
          <label className="check">
            <input type="checkbox" checked={every} onChange={(e) => setEvery(e.target.checked)} /> The same every day
          </label>
        </>
      )}
      <MealPicker k={k} usual onPick={pick} />
    </Sheet>
  )
}

/** What the weekly cook is, and when. */
function BatchSheet({ k, onClose }: { k: KitchenState; onClose: () => void }) {
  const weekly = k.settings.weeklyBatch
  const [day, setDay] = useState(weekly?.day ?? 0)
  const [part, setPart] = useState<DayPart>(weekly?.part ?? 'afternoon')
  const [recipeId, setRecipeId] = useState(weekly?.recipeId ?? '')
  const bases = k.eatable.filter((r) => r.role === 'base').sort((a, b) => (a.effort ?? 2) - (b.effort ?? 2) || (a.activeMinutes ?? a.estMinutes) - (b.activeMinutes ?? b.estMinutes))
  const save = async (value: typeof weekly) => {
    await setWeeklyBatch(value, k.today, k.settings.mealTimes)
    onClose()
  }
  return (
    <Sheet
      title="Weekly batch cook"
      onClose={onClose}
      actions={
        <>
          <button type="button" className="btn-primary" disabled={!recipeId} onClick={() => save({ recipeId, day, part })}>
            Save
          </button>
          {weekly && (
            <button type="button" className="btn-quiet" onClick={() => save(undefined)}>
              Stop the weekly batch
            </button>
          )}
        </>
      }
    >
      <div className="field">
        <span className="legend">What?</span>
        <div className="task-tiles" role="group" aria-label="What to cook">
          {bases.map((r) => (
            <button key={r.id} type="button" className={recipeId === r.id ? 'on' : ''} aria-pressed={recipeId === r.id} onClick={() => setRecipeId(r.id)}>
              {r.title}
              <span className="hint">
                {r.activeMinutes ?? r.estMinutes} min hands-on, {r.freezes ? 'freezes' : `keeps ${r.keepsDays ?? DEFAULT_KEEPS_DAYS} days`}
              </span>
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="legend">Which day?</span>
        <div className="filters" role="group" aria-label="Which day">
          {DAYS.map((d) => (
            <button key={d} type="button" className={day === d ? 'on' : ''} aria-pressed={day === d} onClick={() => setDay(d)}>
              {DAY_NAME[d]}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <span className="legend">When?</span>
        <div className="filters" role="group" aria-label="When">
          {DAY_PARTS.map((p) => (
            <button key={p} type="button" className={part === p ? 'on' : ''} aria-pressed={part === p} onClick={() => setPart(p)}>
              {PART_LABEL[p]}
            </button>
          ))}
        </div>
      </div>
    </Sheet>
  )
}
