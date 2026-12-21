import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { ArrowLeft, RefreshCw } from 'lucide-react'
import { EFFORT_LABEL, nextRemix, portionsToCook, remixPlan, splitLabel, splitPortions } from '../lib/batch'
import { addDays } from '../lib/expiry'
import { planBatch, startShopRun } from '../lib/kitchenEdit'
import { readyPortions } from '../lib/portions'
import { buildRestock } from '../lib/restock'
import { suggestBases } from '../lib/suggest'
import { restockInput, useKitchen, type Eatable, type KitchenState } from '../lib/useKitchen'

type When = 'today' | 'tomorrow' | 'whenever'
const DAYS = [2, 3, 4]

/** Set up a batch cook: pick a base, how many days, see the remixes, say when, then cook or shop. */
export default function BatchSetup() {
  const k = useKitchen()
  const [params, setParams] = useSearchParams()
  if (!k) return <p className="muted">Loading…</p>
  const chosen = k.eatable.find((r) => r.role === 'base' && String(r.id) === params.get('recipe'))
  return (
    <section>
      <Link to="/cook" className="back source-link">
        <ArrowLeft size={20} aria-hidden /> Cook
      </Link>
      {chosen ? <Setup key={chosen.id} k={k} base={chosen} onChange={() => setParams({})} /> : <PickBase k={k} onPick={(id) => setParams({ recipe: String(id) })} />}
    </section>
  )
}

function PickBase({ k, onPick }: { k: KitchenState; onPick: (id: string) => void }) {
  const [all, setAll] = useState(false)
  const suggested = suggestBases({ portions: k.portions, recipes: k.eatable, pantry: k.freshPantry, byId: k.byId, today: k.today })
  const rest = k.eatable.filter((r) => r.role === 'base' && !suggested.some((s) => s.recipe.id === r.id))
  const choice = (r: Eatable, note?: string) => (
    <li key={r.id}>
      <button type="button" className="choice-card" onClick={() => onPick(r.id)}>
        <span className="eat-title">{r.title}</span>
        <span className="r-nums">
          <span>{EFFORT_LABEL[r.effort ?? 2]}</span>
          <span>{r.activeMinutes ?? r.estMinutes} min hands-on</span>
          {note && <span>{note}</span>}
        </span>
      </button>
    </li>
  )
  return (
    <>
      <header className="page-head">
        <h1>What will you cook?</h1>
        <p className="lede">These use the most of what you already have.</p>
      </header>
      <ul className="choice-list">
        {suggested.map(({ recipe, match }) =>
          choice(recipe, match.total > 0 && match.have > 0 ? `You have ${match.have} of ${match.total} things` : undefined),
        )}
      </ul>
      {all ? (
        <ul className="choice-list">{rest.map((r) => choice(r))}</ul>
      ) : (
        rest.length > 0 && (
          <button type="button" className="btn-quiet" onClick={() => setAll(true)}>
            See all {rest.length + suggested.length} bases
          </button>
        )
      )}
    </>
  )
}

function Setup({ k, base, onChange }: { k: KitchenState; base: Eatable; onChange: () => void }) {
  const navigate = useNavigate()
  const ppd = k.settings.portionsPerDay
  const ready = readyPortions(k.portions, k.today)
  const remixes = k.remixesOf(base.id)
  const [days, setDays] = useState(DAYS.includes(k.settings.coastDays) ? k.settings.coastDays : 3)
  const [plan, setPlan] = useState(() => remixPlan(remixes, days))
  const [when, setWhen] = useState<When>('whenever')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const portions = portionsToCook(days, ppd, ready)
  const split = splitPortions(portions, base, ppd, ready)
  const changeDays = (d: number) => {
    setDays(d)
    setPlan(remixPlan(remixes, d))
  }
  const plannedFor = when === 'today' ? k.today : when === 'tomorrow' ? addDays(k.today, 1) : undefined
  const batch = { recipeId: base.id, portions, coastDays: days, plannedFor, remixPlan: plan }
  const list = buildRestock('batch', restockInput(k, { ...batch, status: 'planned', createdOn: k.today }))
  // only what the cook itself and its remixes need: your always-keep foods are not a reason to shop before cooking
  const needed = list.items.filter((i) => i.reasons.some((r) => r.startsWith('For ')))
  const byTitle = new Map(remixes.map((r) => [r.id, r]))

  const save = async (then: 'cook' | 'shop' | 'plan') => {
    setBusy(true)
    setError(null)
    try {
      const id = await planBatch(batch)
      if (then === 'shop') {
        await startShopRun('batch', list.items, id)
        navigate('/shop')
      } else if (then === 'cook') navigate(`/cook/batch/${id}/cook`)
      else navigate('/cook')
    } catch (e) {
      setBusy(false)
      setError(`That did not save: ${e instanceof Error ? e.message : String(e)}`)
    }
  }

  return (
    <>
      <header className="page-head">
        <h1>{base.title}</h1>
        <button type="button" className="btn-quiet change-base" onClick={onChange}>
          Pick a different one
        </button>
      </header>

      <div className="block-head first">
        <h2>How many days of food?</h2>
      </div>
      <div className="filters" role="group" aria-label="Days of food">
        {DAYS.map((d) => (
          <button key={d} type="button" aria-pressed={days === d} className={days === d ? 'on' : ''} onClick={() => changeDays(d)}>
            {d} days
          </button>
        ))}
      </div>
      <p className="summary" role="status">
        {splitLabel(portions, split)}
      </p>
      {ready > 0 && <p className="hint">You already have {ready} portions ready, so this makes a little less.</p>}

      <div className="block-head">
        <h2>How you&apos;ll eat it</h2>
        <p>Tap a day to swap it for another remix.</p>
      </div>
      <ol className="remix-plan">
        <li>
          <span className="day-label">Day 1</span> {base.title}, as it is
        </li>
        {plan.map((id, i) => (
          <li key={i}>
            {remixes.length > 1 ? (
              <button
                type="button"
                className="remix-row"
                aria-label={`Swap day ${i + 2}`}
                onClick={() => setPlan(plan.map((x, j) => (j === i ? nextRemix(remixes.map((r) => r.id), x) : x)))}
              >
                <span className="day-label">Day {i + 2}</span>{' '}
                <span>{byTitle.get(id)?.title}</span>
                <RefreshCw size={18} aria-hidden className="swap-icon" />
              </button>
            ) : (
              <>
                <span className="day-label">Day {i + 2}</span> {byTitle.get(id)?.title}
              </>
            )}
          </li>
        ))}
      </ol>

      <div className="block-head">
        <h2>When?</h2>
        <p>&quot;Whenever&quot; never runs late. It just waits until you have the energy.</p>
      </div>
      <div className="filters" role="group" aria-label="When to cook">
        {(['today', 'tomorrow', 'whenever'] as When[]).map((w) => (
          <button key={w} type="button" aria-pressed={when === w} className={when === w ? 'on' : ''} onClick={() => setWhen(w)}>
            {w === 'today' ? 'Today' : w === 'tomorrow' ? 'Tomorrow' : 'Whenever'}
          </button>
        ))}
      </div>

      <div className="block-head">
        <h2>{needed.length === 0 ? 'You have everything' : `${needed.length} ${needed.length === 1 ? 'thing' : 'things'} to buy`}</h2>
        {needed.length > 0 && (
          <p>
            {needed
              .slice(0, 6)
              .map((i) => k.byId.get(i.ingredientId)?.name.toLowerCase())
              .join(', ')}
            {needed.length > 6 ? ` and ${needed.length - 6} more` : ''}
          </p>
        )}
      </div>
      {error && (
        <p className="hint" role="alert">
          {error}
        </p>
      )}
      <div className="actions">
        {needed.length === 0 ? (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => save('cook')}>
            Cook now
          </button>
        ) : (
          <button type="button" className="btn-primary" disabled={busy} onClick={() => save('shop')}>
            Make a shopping list
          </button>
        )}
        <button type="button" className="btn-quiet" disabled={busy} onClick={() => save('plan')}>
          Just plan it
        </button>
      </div>
    </>
  )
}
