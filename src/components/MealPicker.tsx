import { useId, useState } from 'react'
import { makeablePlates } from '../lib/suggest'
import { eatFirst, portionWhen } from '../lib/portions'
import { LOW_EFFORT_MINUTES, choiceLabel, remixesFor } from '../lib/usualWeek'
import type { Eatable, KitchenState } from '../lib/useKitchen'
import type { MealChoice } from '../types'

interface Option {
  choice: MealChoice
  label: string
  note?: string
}

/** Easy things a meal could be, easiest first. Longer recipes only show when you ask for them. */
export default function MealPicker({ k, first = [], usual = false, onPick }: { k: KitchenState; /** Shown at the top, such as this meal's backups. */ first?: MealChoice[]; /** Picking for every week, so what is in the kitchen today does not matter. */ usual?: boolean; onPick: (c: MealChoice) => void }) {
  const id = useId()
  const [text, setText] = useState('')
  const [long, setLong] = useState(false)
  const [find, setFind] = useState('')
  const { weeklyBatch: weekly } = k.settings
  const ctx = { recipes: k.resolved, weekly }

  const seen = new Set<string>()
  const fresh = (options: Option[]) => options.filter((o) => !seen.has(JSON.stringify(o.choice)) && !!seen.add(JSON.stringify(o.choice)))
  const recipe = (r: Eatable): Option => ({ choice: { kind: 'recipe', recipeId: r.id }, label: r.title, note: `${r.estMinutes} min` })

  const batch: Option[] = weekly
    ? [
        { choice: { kind: 'batch' }, label: choiceLabel({ kind: 'batch' }, ctx), note: 'As it is' },
        ...remixesFor(weekly.recipeId, k.eatable).map((r, i): Option => ({ choice: { kind: 'batch', remix: i }, label: r.title, note: `${r.estMinutes} min` })),
      ]
    : []
  const cooked: Option[] = usual ? [] : eatFirst(k.portions.filter((p) => p.recipeId && p.expiresOn >= k.today)).map((p) => ({ choice: { kind: 'recipe', recipeId: p.recipeId! }, label: p.name ?? k.resolved.get(p.recipeId!)?.title ?? 'Cooked food', note: portionWhen(p, k.today) }))
  const haveNow = new Set(makeablePlates({ portions: k.portions, recipes: k.eatable, pantry: k.freshPantry, byId: k.byId, today: k.today }).map((p) => p.recipe.id))
  const plates = k.eatable
    .filter((r) => r.role === 'plate')
    .sort((a, b) => (usual ? 0 : Number(haveNow.has(b.id)) - Number(haveNow.has(a.id))) || a.title.localeCompare(b.title))
    .map((r) => ({ ...recipe(r), note: !usual && haveNow.has(r.id) ? `${r.estMinutes} min, you have it all` : `${r.estMinutes} min` }))
  const quick = k.eatable.filter((r) => !r.role && !r.timeEstimated && r.estMinutes <= LOW_EFFORT_MINUTES).sort((a, b) => a.title.localeCompare(b.title)).slice(0, 12).map(recipe)
  const wanted = find.trim().toLowerCase()
  const longer = long && wanted.length > 1 ? k.eatable.filter((r) => r.role !== 'remix' && r.title.toLowerCase().includes(wanted)).slice(0, 12).map(recipe) : []

  const groups = [
    { label: 'Backups', options: fresh(first.map((c) => ({ choice: c, label: choiceLabel(c, ctx) }))) },
    { label: usual ? 'From the weekly batch' : 'Weekly batch', options: fresh(batch) },
    { label: 'Already cooked', options: fresh(cooked) },
    { label: 'No cooking', options: fresh(plates) },
    { label: `${LOW_EFFORT_MINUTES} minutes or less`, options: fresh(quick) },
  ].filter((g) => g.options.length > 0)

  const tiles = (label: string, options: Option[]) => (
    <div className="field" key={label}>
      <span className="legend">{label}</span>
      <div className="task-tiles" role="group" aria-label={label}>
        {options.map((o) => (
          <button key={JSON.stringify(o.choice)} type="button" onClick={() => onPick(o.choice)}>
            {o.label}
            {o.note && <span className="hint">{o.note}</span>}
          </button>
        ))}
      </div>
    </div>
  )

  return (
    <div className="plan-step">
      {groups.map((g) => tiles(g.label, g.options))}
      <form
        className="field"
        onSubmit={(e) => {
          e.preventDefault()
          if (text.trim()) onPick({ kind: 'text', text: text.trim() })
        }}
      >
        <label htmlFor={`${id}-t`}>Something else</label>
        <div className="task-tiles">
          {['Takeout', 'Freezer meal'].map((t) => (
            <button key={t} type="button" onClick={() => onPick({ kind: 'text', text: t })}>
              {t}
            </button>
          ))}
          {usual && (
            <button type="button" onClick={() => onPick({ kind: 'flexible' })}>
              Decide on the day
            </button>
          )}
        </div>
        <div className="inline-row">
          <input id={`${id}-t`} className="input" value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" placeholder="Anything, in your own words" />
          <button type="submit" className="btn-outline" disabled={!text.trim()}>
            Use this
          </button>
        </div>
      </form>
      {long ? (
        <div className="field">
          <label htmlFor={`${id}-f`}>Find a recipe</label>
          <input id={`${id}-f`} className="input" value={find} onChange={(e) => setFind(e.target.value)} autoComplete="off" />
          {longer.length > 0 && tiles('Recipes', longer)}
        </div>
      ) : (
        <button type="button" className="btn-quiet" onClick={() => setLong(true)}>
          Look through all recipes
        </button>
      )}
    </div>
  )
}
