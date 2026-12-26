import { useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Check } from 'lucide-react'
import { cancelShopRun, finishShopRun, startShopRun, toggleShopItem } from '../lib/kitchenEdit'
import { TIER_LABEL, buildRestock, recommendTier, type RestockList } from '../lib/restock'
import { aisleLabel, formatBuy } from '../lib/shopping'
import { restockInput, useKitchen, type KitchenState } from '../lib/useKitchen'
import type { RestockTier, ShopRun } from '../types'

const TIERS: RestockTier[] = ['week', 'essentials', 'mini', 'batch']
const TIER_BLURB: Record<RestockTier, string> = {
  week: 'What your usual meals need for the next 7 days, minus what you have.',
  essentials: 'Your always-keep foods that are running low. Quick in and out.',
  mini: 'Enough easy food for a few days: plates, and the extras for remixing what you have.',
  batch: 'Everything for your planned batch cook and its remixes.',
}

/** What do I buy on this trip? Pick a restock tier, then tick things off a list that doesn't change while you shop. */
export default function Shop() {
  const k = useKitchen()
  const [done, setDone] = useState<number | null>(null)
  if (!k) return <p className="muted">Loading…</p>
  return (
    <section>
      <header className="page-head">
        <h1>Shop</h1>
      </header>
      {done != null && (
        <p className="added" role="status">
          <Check size={20} aria-hidden /> Put {done} {done === 1 ? 'thing' : 'things'} in your kitchen.{' '}
          <Link to="/kitchen" className="source-link">
            See the kitchen
          </Link>
        </p>
      )}
      {k.run ? <Run k={k} run={k.run as ShopRun & { id: string }} onDone={setDone} /> : <Tiers k={k} onStart={() => setDone(null)} />}
    </section>
  )
}

function Tiers({ k, onStart }: { k: KitchenState; onStart: () => void }) {
  const [params] = useSearchParams()
  const [error, setError] = useState<string | null>(null)
  const input = restockInput(k)
  const lists = Object.fromEntries(TIERS.map((t) => [t, buildRestock(t, input)])) as Record<RestockTier, RestockList>
  const asked = params.get('tier') as RestockTier | null
  const pick = asked && TIERS.includes(asked) && !lists[asked].unavailable ? asked : recommendTier(input, lists)

  return (
    <>
      <p className="lede">What kind of trip is it?</p>
      {error && (
        <p className="hint" role="alert">
          {error}
        </p>
      )}
      <ul className="tier-list">
        {TIERS.map((t) => {
          const list = lists[t]
          const n = list.items.length
          const best = t === pick
          return (
            <li key={t} className={`tier-card${best ? ' best' : ''}${list.unavailable ? ' off' : ''}`}>
              <span className="tier-top">
                <span className="eat-title">{TIER_LABEL[t]}</span>
                {best && <span className="today-tag next">Recommended</span>}
              </span>
              <span className="hint">{TIER_BLURB[t]}</span>
              {list.unavailable ? (
                <span className="tier-meta">
                  {list.unavailable}{' '}
                  <Link to={t === 'week' ? '/meals' : '/cook/batch'} className="source-link">
                    {t === 'week' ? 'Set it up' : 'Plan one'}
                  </Link>
                </span>
              ) : (
                <>
                  <span className="r-nums">
                    <span>{n === 0 ? 'Nothing needed' : `${n} ${n === 1 ? 'item' : 'items'}`}</span>
                    <span>{list.covers}</span>
                  </span>
                  <button
                    type="button"
                    className={best ? 'btn-primary' : 'btn-outline'}
                    disabled={n === 0}
                    onClick={async () => {
                      onStart()
                      try {
                        setError(null)
                        await startShopRun(t, list.items, t === 'batch' ? k.batch?.id : undefined)
                      } catch (e) {
                        setError(`Could not make the list: ${e instanceof Error ? e.message : String(e)}`)
                      }
                    }}
                    aria-label={t === 'week' ? 'Make this week’s list' : `Make the ${TIER_LABEL[t].toLowerCase()} list`}
                  >
                    Make this list
                  </button>
                </>
              )}
            </li>
          )
        })}
      </ul>
      {k.staples.length === 0 && (
        <p className="hint">
          Essentials come from the foods you always keep in.{' '}
          <Link to="/kitchen" className="source-link">
            Choose them in the kitchen
          </Link>
        </p>
      )}
    </>
  )
}

function Run({ k, run, onDone }: { k: KitchenState; run: ShopRun & { id: string }; onDone: (n: number) => void }) {
  const [confirmCancel, setConfirmCancel] = useState(false)
  const items = run.items.filter((i) => k.byId.has(i.ingredientId))
  const ticked = items.filter((i) => i.checked).length
  const aisles = [...new Set(items.map((i) => k.byId.get(i.ingredientId)!.category))]

  return (
    <>
      <p className="summary run-progress" role="status">
        {TIER_LABEL[run.tier]}: {ticked} of {items.length} in the basket
      </p>
      {aisles.map((aisle) => (
        <div key={aisle} className="group">
          <h2 className="group-title">{aisleLabel(aisle)}</h2>
          <ul className="run-list">
            {items
              .filter((i) => k.byId.get(i.ingredientId)!.category === aisle)
              .map((i) => {
                const food = k.byId.get(i.ingredientId)!
                return (
                  <li key={i.ingredientId}>
                    <button type="button" className={`run-row${i.checked ? ' checked' : ''}`} aria-pressed={i.checked} onClick={() => toggleShopItem(run.id, i.ingredientId)}>
                      <span className="run-box" aria-hidden>
                        {i.checked && <Check size={18} />}
                      </span>
                      <span className="run-body">
                        <span className="shop-line">
                          <span className="r-name">{food.name}</span>
                          <span className="shop-buy">{formatBuy(food, i.grams, !!i.allPieces)}</span>
                        </span>
                        <span className="r-nums">
                          {i.reasons.map((r) => (
                            <span key={r}>{r}</span>
                          ))}
                          {i.useFirst && <span className="eat-when urgent">Use first: buy small</span>}
                        </span>
                      </span>
                    </button>
                  </li>
                )
              })}
          </ul>
        </div>
      ))}
      <div className="sheet-actions run-actions">
        <button
          type="button"
          className="btn-primary"
          onClick={async () => {
            onDone(await finishShopRun(run.id, k.byId))
          }}
        >
          Done shopping
        </button>
        {confirmCancel ? (
          <button type="button" className="btn-quiet" onClick={() => cancelShopRun(run.id)}>
            Yes, throw this list away
          </button>
        ) : (
          <button type="button" className="btn-quiet" onClick={() => setConfirmCancel(true)}>
            Cancel list
          </button>
        )}
      </div>
    </>
  )
}
