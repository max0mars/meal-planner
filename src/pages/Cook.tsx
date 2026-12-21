import { Link } from 'react-router-dom'
import { ChefHat, Snowflake } from 'lucide-react'
import { backTo } from '../lib/backTo'
import { EFFORT_LABEL, batchSessions } from '../lib/batch'
import { dropBatch } from '../lib/kitchenEdit'
import { formatDate } from '../lib/pantry'
import { withoutOptional } from '../lib/restock'
import { buildShoppingList } from '../lib/shopping'
import { useKitchen, type Eatable, type KitchenState } from '../lib/useKitchen'
import type { Batch } from '../types'

/** I have energy: what do I make, and how much? */
export default function Cook() {
  const k = useKitchen()
  if (!k) return <p className="muted">Loading…</p>

  const bases = k.eatable.filter((r) => r.role === 'base').sort((a, b) => (a.effort ?? 2) - (b.effort ?? 2) || a.title.localeCompare(b.title))
  const plates = k.eatable.filter((r) => r.role === 'plate').sort((a, b) => a.title.localeCompare(b.title))
  const mine = k.rows.filter((r) => !r.recipe.seedId && !r.recipe.role).map((r) => r.recipe)

  return (
    <section>
      <header className="page-head">
        <h1>Cook</h1>
        <p className="lede">Cook once when you have energy, then eat it a few different ways for days.</p>
      </header>

      {k.batch ? (
        <BatchCard k={k} batch={k.batch} />
      ) : (
        <Link to="/cook/batch" className="btn-primary cook-cta">
          <ChefHat size={20} aria-hidden /> Plan a batch cook
        </Link>
      )}

      <div className="block-head">
        <h2>Bases</h2>
        <p>Big, forgiving cooks. Each comes with quick ways to eat it on the days after.</p>
      </div>
      <ul className="base-list">
        {bases.map((r) => (
          <BaseRow key={r.id} recipe={r} remixes={k.remixesOf(r.id)} />
        ))}
      </ul>

      <div className="block-head">
        <h2>No-cook plates</h2>
        <p>Put together in a few minutes from what you have in.</p>
      </div>
      <ul className="pick-list">
        {plates.map((r) => (
          <li key={r.id}>
            <Link to={`/recipes/${r.id}`} state={backTo('/cook', 'Cook')}>
              <strong>{r.title}</strong>
            </Link>
            <span className="hint">{r.estMinutes} min</span>
          </li>
        ))}
      </ul>

      {mine.length > 0 && (
        <>
          <div className="block-head">
            <h2>Your recipes</h2>
          </div>
          <ul className="pick-list">
            {mine.map((r) => (
              <li key={r.id}>
                <Link to={`/recipes/${r.id}`} state={backTo('/cook', 'Cook')}>
                  <strong>{r.title}</strong>
                </Link>
                <span className="hint">{r.estMinutes} min</span>
              </li>
            ))}
          </ul>
        </>
      )}

      <div className="actions cook-more">
        <Link to="/recipes" className="source-link">
          All recipes
        </Link>
        <Link to="/recipes/new" className="source-link">
          Add your own recipe
        </Link>
      </div>
    </section>
  )
}

function BaseRow({ recipe: r, remixes }: { recipe: Eatable; remixes: Eatable[] }) {
  return (
    <li className="base-row">
      <Link to={`/recipes/${r.id}`} state={backTo('/cook', 'Cook')} className="eat-title">
        {r.title}
      </Link>
      {r.description && <p className="r-desc">{r.description}</p>}
      <span className="r-nums">
        <span>{EFFORT_LABEL[r.effort ?? 2]}</span>
        <span>{r.activeMinutes ?? r.estMinutes} min hands-on</span>
        <span>{r.servings} portions</span>
        <span>Keeps {r.keepsDays ?? 4} days</span>
        {r.freezes && (
          <span>
            <Snowflake size={14} aria-hidden /> Freezes
          </span>
        )}
      </span>
      {remixes.length > 0 && <p className="hint">Then: {remixes.map((x) => x.title).join(', ')}</p>}
      <Link to={`/cook/batch?recipe=${r.id}`} className="btn-outline" aria-label={`Batch cook ${r.title}`}>
        Batch cook this
      </Link>
    </li>
  )
}

/** The batch you are working towards: whether it needs shopping, and the way to cook it. */
function BatchCard({ k, batch }: { k: KitchenState; batch: Batch & { id?: string } }) {
  const recipe = k.resolved.get(batch.recipeId)
  const list = buildShoppingList(batchSessions({ ...batch, remixPlan: [] }, k.today), withoutOptional(k.resolved), k.byId, k.freshPantry)
  const missing = list.toBuy.length
  const title = recipe?.title ?? 'Your batch'
  return (
    <div className="batch-card" role="group" aria-label={`Planned: ${title}`}>
      <span className="eat-kind">Planned batch cook</span>
      <span className="eat-title">{title}</span>
      <span className="r-nums">
        <span>{batch.portions} portions</span>
        <span>{batch.plannedFor ? (batch.plannedFor <= k.today ? 'Today' : formatDate(batch.plannedFor)) : 'Whenever you’re ready'}</span>
        <span>{missing === 0 ? 'You have everything' : `Needs ${missing} ${missing === 1 ? 'thing' : 'things'} from the shop`}</span>
      </span>
      <span className="eat-actions">
        {missing === 0 ? (
          <Link to={`/cook/batch/${batch.id}/cook`} className="btn-primary">
            Cook now
          </Link>
        ) : (
          <>
            <Link to="/shop?tier=batch" className="btn-primary">
              Shopping list
            </Link>
            <Link to={`/cook/batch/${batch.id}/cook`} className="btn-outline">
              Cook anyway
            </Link>
          </>
        )}
        <button type="button" className="btn-quiet" onClick={() => dropBatch(batch.id!)}>
          Not happening
        </button>
      </span>
    </div>
  )
}
