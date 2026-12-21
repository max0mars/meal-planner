import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { Apple, ChefHat, Settings as SettingsIcon, Snowflake, Utensils } from 'lucide-react'
import Sheet, { UndoNote } from '../components/Sheet'
import { db } from '../db'
import { backTo } from '../lib/backTo'
import { isWaiting } from '../lib/batch'
import { batchLater, dropBatch, eatPortion, eatRecipe, freezePortions, keepPortions, logOther, restorePortions, setStaple, thawPortions, tossPortions, undoLog, updateBatch } from '../lib/kitchenEdit'
import { coverageLabel, daysCovered, eatFirst, portionName, portionStatus, portionWhen, where } from '../lib/portions'
import { effectiveSensitivity } from '../lib/sensitivity'
import { makeablePlates, nowCards, rescueIdeas, suggestBases, type NowCard } from '../lib/suggest'
import { useKitchen, type Eatable, type KitchenState } from '../lib/useKitchen'
import NowNextCard from '../time/NowNextCard'
import PlanPrompt from '../time/PlanPrompt'
import type { Leftover, Staple } from '../types'

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** What's the easiest thing to eat right now? Up to three answers, and gentle prompts when something needs you. */
export default function Now() {
  const k = useKitchen()
  const [note, setNote] = useState<{ text: string; undo?: () => Promise<unknown> } | null>(null)
  const [more, setMore] = useState(false)
  // the time, refreshed each minute, for "it's been 5 hours"
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  if (!k) return <p className="muted">Loading…</p>
  const { settings, today } = k

  const firstRun = !settings.onboarded && k.portions.length === 0 && k.pantry.length === 0 && k.staples.length === 0
  if (firstRun) return <Setup k={k} />

  const nutrition = (recipeId?: string) => {
    const row = recipeId != null ? k.recipeById.get(recipeId) : undefined
    return { kcal: row?.nutrition.kcalPerServing ?? 0, protein: row?.nutrition.proteinPerServing ?? 0 }
  }
  const name = (p: Leftover) => portionName(p, k.resolved)
  const logged = (text: string, logId: string | undefined) => setNote(logId == null ? null : { text, undo: () => undoLog(logId) })

  const eat = async (p: Leftover) => logged(`Logged ${name(p)}.`, await eatPortion(p.id!, { label: name(p), ...nutrition(p.recipeId) }))
  const make = async (r: Eatable) => logged(`Logged ${r.title}.`, await eatRecipe(r, k.byId))
  const toss = async (p: Leftover) => {
    const gone = await tossPortions(p.id!)
    if (gone) setNote({ text: `Tossed ${name(p)}.`, undo: () => restorePortions(gone) })
  }
  const freezes = (p: Leftover) => (p.recipeId != null ? k.resolved.get(p.recipeId)?.freezes !== false : true)

  const input = { portions: k.portions, recipes: k.eatable, pantry: k.freshPantry, byId: k.byId, today }
  const cards = nowCards(input)
  const expired = k.portions.filter((p) => p.servingsLeft > 0 && portionStatus(p, today) === 'expired')
  const waiting = k.batches.filter((b) => isWaiting(b, today))
  const days = daysCovered(k.portions, settings.portionsPerDay, today)
  const low = days <= 1 && !k.batch
  const lastAte = k.logs.map((l) => l.at).filter((a): a is string => !!a).sort().at(-1)
  const hoursSince = lastAte ? (now - new Date(lastAte).getTime()) / 3_600_000 : null
  const nudge = settings.eatNudgeHours > 0 && hoursSince != null && hoursSince >= settings.eatNudgeHours
  const todays = k.logs.filter((l) => l.date === today)
  const eaten = todays.reduce((s, l) => ({ kcal: s.kcal + l.kcal, protein: s.protein + l.protein }), { kcal: 0, protein: 0 })

  const card = (c: NowCard, i: number) => {
    // one main button on the screen: the first suggestion's
    const main = i === 0 ? 'btn-primary' : 'btn-outline'
    if (c.kind === 'portion') {
      const p = c.portion
      const urgent = c.status === 'last-day' || c.status === 'soon'
      return (
        <li key={`p${p.id}`} className={`eat-card portion${urgent ? ' urgent' : ''}`}>
          <span className="eat-kind">Cooked, ready</span>
          <span className="eat-title">{name(p)}</span>
          <span className="r-nums">
            <span>{plural(p.servingsLeft, 'portion')} left</span>
            <span className={urgent ? 'eat-when urgent' : 'eat-when'}>{portionWhen(p, today)}</span>
          </span>
          <span className="eat-actions">
            <button type="button" className={main} onClick={() => eat(p)} aria-label={`Eat one: ${name(p)}`}>
              Eat one
            </button>
            {urgent && freezes(p) && (
              <button type="button" className="btn-outline" onClick={() => freezePortions(p.id!, p.servingsLeft)}>
                <Snowflake size={18} aria-hidden /> Freeze {p.servingsLeft === 1 ? 'it' : p.servingsLeft}
              </button>
            )}
          </span>
        </li>
      )
    }
    const r = c.recipe
    const remix = c.kind === 'remix'
    return (
      <li key={`r${r.id}`} className="eat-card">
        <span className="eat-kind">{remix ? `Remix of ${name(c.portion)}` : 'No cooking'}</span>
        <Link to={`/recipes/${r.id}`} state={backTo('/now', 'Now')} className="eat-title">
          {r.title}
        </Link>
        <span className="r-nums">
          <span>{r.estMinutes} min</span>
          {remix && <span>Uses {plural(r.portionsUsed ?? 1, 'portion')}</span>}
          {c.match.soon.length > 0 && <span className="eat-when urgent">Uses up {c.match.soon.join(', ').toLowerCase()}</span>}
        </span>
        <span className="eat-actions">
          <button type="button" className={main} onClick={() => make(r)} aria-label={`${remix ? 'Make it' : 'Have it'}: ${r.title}`}>
            <Utensils size={18} aria-hidden /> {remix ? 'Make it' : 'Have it'}
          </button>
        </span>
      </li>
    )
  }

  return (
    <section>
      <header className="page-head now-head">
        <div className="now-title">
          <h1>Now</h1>
          <Link to="/settings" className="icon-btn" aria-label="Settings">
            <SettingsIcon size={24} aria-hidden />
          </Link>
        </div>
        <p className="summary now-meter">
          {coverageLabel(days)}
          <span className="meter" aria-hidden>
            {Array.from({ length: 4 }, (_, i) => (
              <span key={i} className={i < Math.floor(days) ? 'on' : i < days ? 'half' : ''} />
            ))}
          </span>
        </p>
        {settings.showNutrition && (
          <p className="hint">
            Today: {Math.round(eaten.kcal).toLocaleString()} of {settings.kcalTarget.toLocaleString()} kcal, {Math.round(eaten.protein)} of {settings.proteinTarget} g protein
          </p>
        )}
      </header>

      <NowNextCard />
      <PlanPrompt />

      {note && (
        <UndoNote
          text={note.text}
          onUndo={
            note.undo &&
            (async () => {
              await note.undo!()
              setNote(null)
            })
          }
        />
      )}

      {expired.map((p) => (
        <div key={`x${p.id}`} className="prompt" role="group" aria-label={`${name(p)} is past its date`}>
          <p>
            <strong>{name(p)}</strong> is past its eat-by date. Still good?
          </p>
          <span className="eat-actions">
            <button type="button" className="btn-outline" onClick={() => keepPortions(p.id!)}>
              Keep 2 more days
            </button>
            <button type="button" className="btn-quiet" onClick={() => toss(p)}>
              Toss it
            </button>
          </span>
        </div>
      ))}

      {waiting.map((b) => {
        const title = k.resolved.get(b.recipeId)?.title ?? 'Your batch'
        return (
          <div key={`b${b.id}`} className="prompt" role="group" aria-label={`${title} is still waiting`}>
            <p>
              <strong>{title}</strong> is still waiting to be cooked. No problem.
            </p>
            <span className="eat-actions">
              <button type="button" className="btn-outline" onClick={() => updateBatch(b.id!, { plannedFor: today })}>
                Cook today
              </button>
              <button type="button" className="btn-outline" onClick={() => batchLater(b.id!)}>
                Later
              </button>
              <button
                type="button"
                className="btn-quiet"
                onClick={async () => {
                  await dropBatch(b.id!)
                  setMore(true)
                }}
              >
                Not happening
              </button>
            </span>
          </div>
        )
      })}

      {nudge && hoursSince != null && (
        <p className="prompt soft" role="status">
          It&apos;s been about {plural(Math.floor(hoursSince), 'hour')} since you last ate. The first one below takes no effort.
        </p>
      )}

      {cards.length > 0 ? (
        <ul className="eat-list" aria-label="Easy things to eat">
          {cards.map(card)}
        </ul>
      ) : (
        <div className="empty-now">
          <p>Nothing ready to eat right now, and nothing to put a plate together from.</p>
          <span className="eat-actions">
            <Link to="/shop" className="btn-primary">
              Restock
            </Link>
            <Link to="/cook" className="btn-outline">
              <ChefHat size={18} aria-hidden /> Cook something
            </Link>
          </span>
        </div>
      )}

      {low && cards.length > 0 && (
        <div className="prompt soft" role="group" aria-label="Food runs low">
          <p>Food runs low soon. When you have a bit of energy:</p>
          <span className="eat-actions">
            <Link to="/cook" className="btn-outline">
              Plan a batch
            </Link>
            <Link to="/shop?tier=mini" className="btn-outline">
              3-day mini-run
            </Link>
          </span>
        </div>
      )}

      <button type="button" className="btn-outline something-else" onClick={() => setMore(true)}>
        Something else
      </button>

      {more && (
        <SomethingElse
          k={k}
          shown={cards}
          onClose={() => setMore(false)}
          onEat={async (p) => {
            await eat(p)
            setMore(false)
          }}
          onMake={async (r) => {
            await make(r)
            setMore(false)
          }}
          onOther={async () => {
            logged('Logged something else.', await logOther())
            setMore(false)
          }}
        />
      )}
    </section>
  )
}

/** Everything else you could eat, and what to make when plans fall apart. */
function SomethingElse({
  k,
  shown,
  onClose,
  onEat,
  onMake,
  onOther,
}: {
  k: KitchenState
  shown: NowCard[]
  onClose: () => void
  onEat: (p: Leftover) => void
  onMake: (r: Eatable) => void
  onOther: () => void
}) {
  const { today } = k
  const input = { portions: k.portions, recipes: k.eatable, pantry: k.freshPantry, byId: k.byId, today }
  const seen = new Set(shown.map((c) => (c.kind === 'portion' ? `p${c.portion.id}` : `r${c.recipe.id}`)))
  const portions = eatFirst(k.portions.filter((p) => p.expiresOn >= today)).filter((p) => !seen.has(`p${p.id}`))
  const plates = makeablePlates(input).filter((p) => !seen.has(`r${p.recipe.id}`))
  const ideas = rescueIdeas(input)

  return (
    <Sheet title="Something else" onClose={onClose}>
      <button type="button" className="btn-outline" onClick={onOther}>
        <Apple size={18} aria-hidden /> I ate something else
      </button>

      {portions.length > 0 && (
        <div className="sheet-section">
          <h3>Cooked food</h3>
          <ul className="pick-list">
            {portions.map((p) => {
              const frozen = where(p) === 'freezer'
              return (
                <li key={p.id}>
                  <span>
                    <strong>{portionName(p, k.resolved)}</strong>
                    <span className="hint">
                      {' '}
                      {plural(p.servingsLeft, 'portion')}, {portionWhen(p, today).toLowerCase()}
                    </span>
                  </span>
                  {frozen ? (
                    <button type="button" className="btn-outline" onClick={() => thawPortions(p.id!)}>
                      Move to fridge
                    </button>
                  ) : (
                    <button type="button" className="btn-outline" onClick={() => onEat(p)}>
                      Eat one
                    </button>
                  )}
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {plates.length > 0 && (
        <div className="sheet-section">
          <h3>No cooking</h3>
          <ul className="pick-list">
            {plates.map(({ recipe }) => (
              <li key={recipe.id}>
                <span>
                  <strong>{recipe.title}</strong>
                  <span className="hint"> {recipe.estMinutes} min</span>
                </span>
                <button type="button" className="btn-outline" onClick={() => onMake(recipe)}>
                  Have it
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="sheet-section">
        <h3>Plans fell apart?</h3>
        <p className="hint">What you could make from what&apos;s left, using up food that goes off first.</p>
        {ideas.length === 0 ? (
          <p className="hint">Nothing comes to mind from what&apos;s in the kitchen. A 3-day mini-run in Shop would get you going again.</p>
        ) : (
          <ul className="pick-list">
            {ideas.map(({ recipe, match, nothingToBuy }) => (
              <li key={recipe.id}>
                <span>
                  <Link to={`/recipes/${recipe.id}`} state={backTo('/now', 'Now')}>
                    <strong>{recipe.title}</strong>
                  </Link>
                  <span className="r-nums">
                    {match.soon.length > 0 && <span className="eat-when urgent">Uses up {match.soon.join(', ').toLowerCase()}</span>}
                    <span>{nothingToBuy ? 'Nothing to buy' : `Missing ${match.missing.join(', ').toLowerCase()}`}</span>
                  </span>
                </span>
                {recipe.role === 'base' ? (
                  <Link to={`/cook/batch?recipe=${recipe.id}`} className="btn-outline">
                    Batch cook
                  </Link>
                ) : nothingToBuy ? (
                  <button type="button" className="btn-outline" onClick={() => onMake(recipe)}>
                    Make it
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        )}
      </div>
    </Sheet>
  )
}

/** The foods offered on first run, with how much counts as "stocked", and which are ticked to start with. */
const STARTER_STAPLES: { name: string; label: string; keepQty: number; unit: Staple['unit']; on?: boolean }[] = [
  { name: 'Eggs', label: 'Eggs', keepQty: 12, unit: 'piece', on: true },
  { name: 'Whole wheat bread', label: 'Bread', keepQty: 10, unit: 'piece', on: true },
  { name: 'Greek yogurt (nonfat)', label: 'Yogurt', keepQty: 500, unit: 'g', on: true },
  { name: 'Cheddar cheese', label: 'Cheese', keepQty: 200, unit: 'g', on: true },
  { name: 'Banana', label: 'Bananas', keepQty: 5, unit: 'piece', on: true },
  { name: 'Apple', label: 'Apples', keepQty: 5, unit: 'piece' },
  { name: 'Peanut butter', label: 'Peanut butter', keepQty: 300, unit: 'g' },
  { name: 'Rolled oats', label: 'Oats', keepQty: 500, unit: 'g' },
  { name: 'Hummus', label: 'Hummus', keepQty: 200, unit: 'g' },
  { name: 'Canned tuna', label: 'Tinned tuna', keepQty: 240, unit: 'g' },
  { name: 'Rice cakes', label: 'Rice cakes', keepQty: 100, unit: 'g' },
  { name: 'White rice', label: 'Rice', keepQty: 1000, unit: 'g' },
  { name: 'Wheat pasta', label: 'Pasta', keepQty: 500, unit: 'g' },
  { name: 'Flour tortillas', label: 'Tortillas', keepQty: 8, unit: 'piece' },
]

/** First run: tick the foods you like to always have in and a big cook you'd make. One screen, one button. */
function Setup({ k }: { k: KitchenState }) {
  const navigate = useNavigate()
  const options = useMemo(
    () =>
      STARTER_STAPLES.map((s) => ({ ...s, food: k.data.ingredients.find((i) => i.name === s.name) })).filter(
        (s) => s.food && effectiveSensitivity(s.food, k.data.levels).level !== 'major',
      ),
    [k.data],
  )
  const [picked, setPicked] = useState(() => new Set(options.filter((o) => o.on).map((o) => o.name)))
  const bases = suggestBases({ portions: [], recipes: k.eatable, pantry: [], byId: k.byId, today: k.today }, 4)
  const [liked, setLiked] = useState<Set<string>>(new Set())
  const toggle = <T,>(set: Set<T>, v: T) => {
    const next = new Set(set)
    if (!next.delete(v)) next.add(v)
    return next
  }

  // skipping saves nothing but the fact that you have seen this
  const finish = async (save: boolean) => {
    if (save) {
      for (const o of options) if (picked.has(o.name)) await setStaple({ ingredientId: o.food!.id!, keepQty: o.keepQty, unit: o.unit })
      for (const id of liked) await db.recipes.update(id, { rating: 'like' })
    }
    await db.settings.update('settings', { onboarded: true })
    if (save) navigate('/shop?tier=essentials')
  }

  return (
    <section>
      <header className="page-head">
        <h1>Let&apos;s get you fed</h1>
        <p className="lede">Two quick choices. You can change them any time.</p>
      </header>

      <div className="block-head first">
        <h2>Foods you like to always have in</h2>
        <p>Grab-and-eat basics. They go on your shopping list when they run low.</p>
      </div>
      <div className="filters" role="group" aria-label="Foods to always have in">
        {options.map((o) => (
          <button key={o.name} type="button" aria-pressed={picked.has(o.name)} className={picked.has(o.name) ? 'on' : ''} onClick={() => setPicked(toggle(picked, o.name))}>
            {o.label}
          </button>
        ))}
      </div>

      <div className="block-head">
        <h2>A big cook you&apos;d make (optional)</h2>
        <p>Cook once when you have energy, and eat it a few different ways for days.</p>
      </div>
      <div className="filters" role="group" aria-label="Big cooks you would make">
        {bases.map(({ recipe }) => (
          <button key={recipe.id} type="button" aria-pressed={liked.has(recipe.id)} className={liked.has(recipe.id) ? 'on' : ''} onClick={() => setLiked(toggle(liked, recipe.id))}>
            {recipe.title}
          </button>
        ))}
      </div>

      <div className="actions setup-actions">
        <button type="button" className="btn-primary" onClick={() => finish(true)}>
          Done: make my shopping list
        </button>
        <button type="button" className="btn-quiet" onClick={() => finish(false)}>
          Skip for now
        </button>
      </div>
    </section>
  )
}
