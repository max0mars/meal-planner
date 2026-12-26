import { useState } from 'react'
import { Clock, Utensils } from 'lucide-react'
import { thawOne } from '../lib/kitchenEdit'
import { changeUsual, eatMeal, skipMeal, snoozeMeal, swapMeal, uneatMeal } from '../lib/mealEdit'
import { todayIso } from '../lib/pantry'
import { where } from '../lib/portions'
import { useKitchen } from '../lib/useKitchen'
import { SLOT_LABEL, usualId, type PlannedMeal } from '../lib/usualWeek'
import type { Run } from '../time/ItemSheet'
import { weekdayOf } from '../time/schedule'
import type { UsualMeal } from '../types'
import MealPicker from './MealPicker'
import Sheet from './Sheet'

/** Ate it, Swap and In a bit: the three answers to "time to eat". */
export function MealButtons({ meal, run, onSwap, onAny }: { meal: PlannedMeal; run: Run; onSwap: () => void; /** After any answer. */ onAny?: () => void }) {
  const k = useKitchen()
  return (
    <div className="big-actions">
      <button
        type="button"
        className="btn-primary"
        disabled={!k}
        onClick={() => {
          if (meal.choice.kind === 'flexible') onSwap()
          else run(`Logged ${meal.label}.`, eatMeal(meal, k!.resolved, k!.byId))
          onAny?.()
        }}
      >
        <Utensils size={20} aria-hidden /> {meal.choice.kind === 'flexible' ? 'Pick something' : 'Ate it'}
      </button>
      <button type="button" className="btn-outline" onClick={() => { onSwap(); onAny?.() }}>
        Swap
      </button>
      <button type="button" className="btn-outline" onClick={() => { run('I will ask again in 15 minutes.', snoozeMeal(meal)); onAny?.() }}>
        <Clock size={20} aria-hidden /> In a bit
      </button>
    </div>
  )
}

/** One planned meal: eat it, or swap it for today or for good. */
export default function MealSheet({ meal, usual, onClose, run }: { meal: PlannedMeal; usual: UsualMeal[]; onClose: () => void; run: Run }) {
  const k = useKitchen()
  const [always, setAlways] = useState(false)
  if (!k) return null
  const mine = usual.find((u) => u.id === usualId(weekdayOf(meal.date), meal.slot))
  const today = meal.date === todayIso()
  const act: Run = (text, action) => {
    run(text, action)
    onClose()
  }
  return (
    <Sheet title={`${SLOT_LABEL[meal.slot]}: ${meal.label}`} onClose={onClose}>
      {meal.note && <p className="lede">{meal.note}</p>}
      {meal.status === 'eaten' ? (
        <div className="big-actions">
          <button type="button" className="btn-outline" onClick={() => act('Marked as not eaten.', uneatMeal(meal))}>
            I didn&apos;t eat this
          </button>
        </div>
      ) : (
        <div className="big-actions">
          {today && meal.choice.kind !== 'flexible' && (
            <button type="button" className="btn-primary" onClick={() => act(`Logged ${meal.label}.`, eatMeal(meal, k.resolved, k.byId))}>
              <Utensils size={20} aria-hidden /> Ate it
            </button>
          )}
          {meal.portion && where(meal.portion) === 'freezer' && (
            <button type="button" className="btn-outline" onClick={() => act('One portion moved to the fridge.', thawOne(meal.portion!.id).then(() => undefined))}>
              I took one out of the freezer
            </button>
          )}
          <button type="button" className="btn-outline" onClick={() => act(`No ${SLOT_LABEL[meal.slot].toLowerCase()} this time.`, skipMeal(meal))}>
            Skip this meal
          </button>
        </div>
      )}
      <h3>Have something else</h3>
      <div className="filters" role="group" aria-label="For how long">
        <button type="button" className={always ? '' : 'on'} aria-pressed={!always} onClick={() => setAlways(false)}>
          Just this once
        </button>
        <button type="button" className={always ? 'on' : ''} aria-pressed={always} onClick={() => setAlways(true)}>
          Change it every week
        </button>
      </div>
      <MealPicker k={k} first={mine?.backups} usual={always} onPick={(c) => (always ? act('Changed for every week.', changeUsual(meal, c)) : act('Swapped for this once.', swapMeal(meal, c)))} />
    </Sheet>
  )
}
