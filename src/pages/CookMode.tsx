import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Minus, Plus } from 'lucide-react'
import { splitLabel, splitPortions } from '../lib/batch'
import { lineName } from '../lib/flexible'
import { cookBatch } from '../lib/kitchenEdit'
import { readyPortions } from '../lib/portions'
import { factorForServings, formatAmount, scaleLines } from '../lib/scaling'
import { isStaple } from '../lib/shopping'
import { useKitchen } from '../lib/useKitchen'

/**
 * Cooking a batch: what to get out, then one step at a time in large type, then how many portions it made. Saving puts
 * the portions in the fridge and freezer and takes what it used out of the kitchen.
 */
export default function CookMode() {
  const { id } = useParams()
  const k = useKitchen()
  const navigate = useNavigate()
  const [step, setStep] = useState(0)
  const [made, setMade] = useState<number | null>(null)
  if (!k) return <p className="muted">Loading…</p>

  const batch = k.batches.find((b) => String(b.id) === id)
  const recipe = batch ? k.resolved.get(batch.recipeId) : undefined
  const row = batch ? k.recipeById.get(batch.recipeId) : undefined
  if (!batch || !recipe || !row) {
    return (
      <section>
        <h1>Batch not found</h1>
        <Link to="/cook" className="source-link">
          Back to Cook
        </Link>
      </section>
    )
  }
  if (batch.status === 'cooked') {
    return (
      <section>
        <h1>Already cooked</h1>
        <p className="lede">{recipe.title} is in the kitchen.</p>
        <Link to="/food" className="btn-primary">
          What can I eat?
        </Link>
      </section>
    )
  }

  const lines = scaleLines(
    recipe.ingredients.filter((l) => !l.leftOut),
    factorForServings(batch.portions, recipe.servings),
  )
  const steps = recipe.steps.length > 0 ? recipe.steps : ['Cook it the way you like.']
  const total = steps.length + 2 // what to get out, the steps, and how many portions
  const portions = made ?? batch.portions
  const ppd = k.settings.portionsPerDay
  const split = splitPortions(portions, { keepsDays: recipe.keepsDays, freezes: recipe.freezes }, ppd, readyPortions(k.portions, k.today))

  const finish = async () => {
    await cookBatch(batch.id!, { ...row.recipe, servings: recipe.servings }, { fridge: split.fridge + split.tooMany, freezer: split.freezer }, k.byId)
    navigate('/today')
  }

  return (
    <section className="cook-mode">
      <div className="cook-top">
        <Link to="/cook" className="back source-link">
          <ArrowLeft size={20} aria-hidden /> Stop
        </Link>
        <span className="hint" aria-live="polite">
          {step + 1} of {total}
        </span>
      </div>
      <h1>{recipe.title}</h1>

      {step === 0 && (
        <div className="cook-step">
          <h2>Get these out</h2>
          <ul className="cook-lines">
            {lines.map((l, i) => {
              const food = k.byId.get(l.ingredientId)
              const staple = food ? isStaple(food) : false
              return (
                <li key={i}>
                  {!staple && <b>{formatAmount(l.qty, l.unit)}</b>} {lineName(l, k.byId)}
                  {l.optional && <span className="hint"> (if you have it)</span>}
                </li>
              )
            })}
          </ul>
          <p className="hint">Amounts are for {batch.portions} portions. Close enough is fine.</p>
        </div>
      )}
      {step > 0 && step <= steps.length && (
        <div className="cook-step">
          <h2>Step {step}</h2>
          <p className="step-big">{steps[step - 1]}</p>
        </div>
      )}
      {step === steps.length + 1 && (
        <div className="cook-step">
          <h2>Done. How many portions did it make?</h2>
          <div className="stepper big">
            <button type="button" aria-label="Fewer portions" disabled={portions <= 1} onClick={() => setMade(portions - 1)}>
              <Minus size={20} aria-hidden />
            </button>
            <span className="stat-num" aria-live="polite">
              {portions}
            </span>
            <button type="button" aria-label="More portions" onClick={() => setMade(portions + 1)}>
              <Plus size={20} aria-hidden />
            </button>
          </div>
          <p className="summary">{splitLabel(portions, split)}</p>
        </div>
      )}

      <div className="sheet-actions cook-nav">
        {step > 0 && (
          <button type="button" className="btn-outline" onClick={() => setStep(step - 1)}>
            Back
          </button>
        )}
        {step < total - 1 ? (
          <button type="button" className="btn-primary" onClick={() => setStep(step + 1)}>
            {step === 0 ? 'Start' : 'Next'}
          </button>
        ) : (
          <button type="button" className="btn-primary" onClick={finish}>
            Put it away
          </button>
        )}
      </div>
    </section>
  )
}
