import { useMemo, useState } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { Plus, ReceiptText, Snowflake, X } from 'lucide-react'
import { db } from '../db'
import AddGroceries, { type QuickPicks } from '../components/AddGroceries'
import IngredientPicker from '../components/IngredientPicker'
import ReceiptFlow from '../components/ReceiptFlow'
import Sheet, { UndoNote } from '../components/Sheet'
import { TAG_LABEL } from '../data/tags'
import { eatPortion, freezePortions, removeStaple, restorePortions, setStaple, thawPortions, tossPortions, undoLog } from '../lib/kitchenEdit'
import { eatFirst, portionName, portionStatus, portionWhen, where } from '../lib/portions'
import { formatAmount } from '../lib/scaling'
import { useRecipeRows } from '../lib/useRecipeRows'
import {
  LOCATION_LABEL,
  LOCATION_ORDER,
  SOON_DAYS,
  daysLeft,
  amountLabel,
  defaultUnit,
  expiryLabel,
  expiryStatus,
  formatDate,
  groupByUrgency,
  locationsFor,
  timeLeftFraction,
  todayIso,
} from '../lib/pantry'
import { effectiveSensitivity, tagLevelMap } from '../lib/sensitivity'
import { useShoppingFoodIds } from '../lib/useShoppingFoodIds'
import type { Ingredient, Leftover, PantryItem, StorageLocation } from '../types'

type Filter = 'all' | StorageLocation

function plural(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`
}

/** What the urgency groups are called here: food to check, food to use first, and the rest. */
const GROUP_TITLE: Record<string, string> = { expired: 'Past date: check it', soon: 'Use first', later: 'Everything else' }

/** What you have: cooked food first, then food to use first, then everything else. */
export default function Kitchen() {
  const [adding, setAdding] = useState(false)
  const [filter, setFilter] = useState<Filter>('all')
  const [openId, setOpenId] = useState<number | null>(null)
  const [scanning, setScanning] = useState(false)
  const [receiptNote, setReceiptNote] = useState('')
  const [removed, setRemoved] = useState<{ item: PantryItem; name: string } | null>(null)
  const [note, setNote] = useState<{ text: string; undo?: () => Promise<unknown> } | null>(null)
  const [editingStaples, setEditingStaples] = useState(false)
  const onShoppingList = useShoppingFoodIds()
  const rows = useRecipeRows()
  const portions = useLiveQuery(() => db.leftovers.toArray(), [])
  const staples = useLiveQuery(() => db.staples.toArray(), [])

  const items = useLiveQuery(() => db.pantryItems.toArray(), [])
  const ingredients = useLiveQuery(() => db.ingredients.toArray(), [])
  const tagRows = useLiveQuery(() => db.tagSensitivities.toArray(), [])
  const today = todayIso()

  const byId = useMemo(() => new Map((ingredients ?? []).map((i) => [i.id!, i])), [ingredients])
  const levels = useMemo(() => tagLevelMap(tagRows ?? []), [tagRows])
  const visible = useMemo(
    () => (items ?? []).filter((p) => byId.has(p.ingredientId) && (filter === 'all' || p.location === filter)),
    [items, byId, filter],
  )
  const groups = useMemo(() => groupByUrgency(visible, today), [visible, today])

  // Tappable starting points for the add form: what you bought recently, else common staples.
  // Foods that are Major for you are never suggested.
  const quickPicks = useMemo<QuickPicks>(() => {
    const allowed = (i: Ingredient) => effectiveSensitivity(i, levels).level !== 'major'
    const recent: Ingredient[] = []
    const seen = new Set<number>()
    const newestFirst = [...(items ?? [])].sort((a, b) => b.purchasedOn.localeCompare(a.purchasedOn) || (b.id ?? 0) - (a.id ?? 0))
    for (const p of newestFirst) {
      const ing = byId.get(p.ingredientId)
      if (ing && !seen.has(ing.id!) && allowed(ing)) {
        seen.add(ing.id!)
        recent.push(ing)
      }
      if (recent.length === 6) break
    }
    if (recent.length > 0) return { title: 'Bought recently', items: recent }
    const staples = ['Eggs', 'Chicken breast', 'White rice', 'Rolled oats', 'Banana', 'Potato', 'Carrot', 'Salmon']
    const common = staples.map((n) => (ingredients ?? []).find((i) => i.name === n)).filter((i): i is Ingredient => !!i && allowed(i))
    return { title: 'Common buys', items: common.slice(0, 6) }
  }, [items, ingredients, byId, levels])

  if (!items || !ingredients || !tagRows || !portions || !staples) return <p className="muted">Loading…</p>
  const stapleIds = new Set(staples.map((s) => s.ingredientId))
  const cooked = eatFirst(portions)
  const titles = new Map((rows?.rows ?? []).map((r) => [r.recipe.id, r.recipe]))
  const name = (p: Leftover) => portionName(p, titles)
  const eat = async (p: Leftover) => {
    const n = p.recipeId != null ? rows?.recipeById.get(p.recipeId)?.nutrition : undefined
    const id = await eatPortion(p.id!, { label: name(p), kcal: n?.kcalPerServing ?? 0, protein: n?.proteinPerServing ?? 0 })
    if (id != null) setNote({ text: `Logged ${name(p)}.`, undo: () => undoLog(id) })
  }
  const toss = async (p: Leftover) => {
    const gone = await tossPortions(p.id!)
    if (gone) setNote({ text: `Tossed ${name(p)}.`, undo: () => restorePortions(gone) })
  }

  const total = items.length
  const pastDate = items.filter((p) => daysLeft(p.expiresOn, today) < 0).length
  const soon = items.filter((p) => {
    const d = daysLeft(p.expiresOn, today)
    return d >= 0 && d <= SOON_DAYS
  }).length

  return (
    <section>
      <header className="page-head">
        <h1>Kitchen</h1>
        {total === 0 && cooked.length === 0 ? (
          <p className="lede">Nothing here yet. Add what you buy and each item gets a use-by date automatically.</p>
        ) : total === 0 ? null : (
          <p className="summary">
            {plural(total, 'item', 'items')}.
            {pastDate > 0 && <span className="avoid"> {pastDate} past date.</span>}
            {soon > 0 && <span className="limit"> {soon} to use in the next {SOON_DAYS} days.</span>}
          </p>
        )}
      </header>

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

      {cooked.length > 0 && (
        <div className="group cooked">
          <h2 className="group-title">
            Cooked food <span className="count">{cooked.reduce((s, p) => s + p.servingsLeft, 0)} portions</span>
          </h2>
          <ul className="pantry-list">
            {cooked.map((p) => {
              const status = portionStatus(p, today)
              const frozen = where(p) === 'freezer'
              return (
                <li key={p.id} className={`portion-row ${status}`}>
                  <span className="pantry-body">
                    <span className="r-name">{name(p)}</span>
                    <span className="r-nums">
                      <span>
                        {p.servingsLeft} {p.servingsLeft === 1 ? 'portion' : 'portions'}
                      </span>
                      <span className="time-left">{portionWhen(p, today)}</span>
                    </span>
                  </span>
                  <span className="eat-actions">
                    {!frozen && (
                      <button type="button" className="btn-outline" onClick={() => eat(p)} aria-label={`Eat one: ${name(p)}`}>
                        Eat one
                      </button>
                    )}
                    {frozen ? (
                      <button type="button" className="btn-outline" onClick={() => thawPortions(p.id!)} aria-label={`Move ${name(p)} to the fridge`}>
                        Move to fridge
                      </button>
                    ) : (
                      <button type="button" className="btn-outline" onClick={() => freezePortions(p.id!, p.servingsLeft)} aria-label={`Freeze ${name(p)}`}>
                        <Snowflake size={18} aria-hidden /> Freeze
                      </button>
                    )}
                    <button type="button" className="btn-quiet" onClick={() => toss(p)} aria-label={`Toss ${name(p)}`}>
                      Toss
                    </button>
                  </span>
                </li>
              )
            })}
          </ul>
        </div>
      )}

      {receiptNote && (
        <p className="added" role="status" key={receiptNote}>
          {receiptNote}
        </p>
      )}

      {removed && (
        <p className="added undo-bar" role="status" key={removed.item.id}>
          <span>Removed {removed.name}.</span>
          <button
            className="btn-quiet"
            onClick={async () => {
              await db.pantryItems.put(removed.item)
              setRemoved(null)
            }}
          >
            Undo
          </button>
        </p>
      )}

      {adding && <AddGroceries ingredients={ingredients} quickPicks={quickPicks} onClose={() => setAdding(false)} />}

      {total > 0 && (
        <div className="filters" role="group" aria-label="Filter by storage place">
          {(['all', ...LOCATION_ORDER] as Filter[]).map((f) => (
            <button key={f} aria-pressed={filter === f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
              {f === 'all' ? 'All' : LOCATION_LABEL[f]}
            </button>
          ))}
        </div>
      )}

      {groups.map((g) => (
        <div key={g.key} className="group">
          <h2 className={`group-title ${g.key}`}>
            {GROUP_TITLE[g.key] ?? g.title} <span className="count">{g.items.length}</span>
          </h2>
          <ul className="pantry-list">
            {g.items.map((p) => (
              <PantryRow
                key={p.id}
                item={p}
                ingredient={byId.get(p.ingredientId)!}
                today={today}
                open={openId === p.id}
                onToggle={() => setOpenId(openId === p.id ? null : p.id!)}
                onRemove={() => {
                  setRemoved({ item: p, name: byId.get(p.ingredientId)!.name })
                  db.pantryItems.delete(p.id!)
                }}
                level={effectiveSensitivity(byId.get(p.ingredientId)!, levels)}
                staple={stapleIds.has(p.ingredientId)}
                onStaple={(on) => (on ? setStaple({ ingredientId: p.ingredientId, keepQty: p.qty, unit: p.unit }) : removeStaple(p.ingredientId))}
              />
            ))}
          </ul>
        </div>
      ))}

      {total > 0 && groups.length === 0 && <p className="empty">Nothing in the {filter} right now.</p>}

      <div className="staples-line">
        <p>
          <strong>Always keep in:</strong>{' '}
          {staples.length === 0
            ? 'nothing yet. Foods you mark go on your essentials list when they run low.'
            : staples
                .map((s) => byId.get(s.ingredientId)?.name)
                .filter(Boolean)
                .join(', ')}
        </p>
        <button type="button" className="btn-quiet" onClick={() => setEditingStaples(true)}>
          Change
        </button>
      </div>
      {editingStaples && <StaplesSheet ingredients={ingredients} onClose={() => setEditingStaples(false)} />}

      {!adding && (
        <button className="btn-outline scan-receipt" onClick={() => setScanning(true)}>
          <ReceiptText size={20} aria-hidden /> Scan a receipt
        </button>
      )}

      {scanning && (
        <ReceiptFlow
          foods={ingredients}
          onList={onShoppingList}
          onClose={() => setScanning(false)}
          onDone={(n) => {
            setScanning(false)
            setReceiptNote(`Added ${n} ${n === 1 ? 'item' : 'items'} from your receipt.`)
          }}
        />
      )}

      {!adding && (
        <button className="fab" onClick={() => setAdding(true)}>
          <Plus size={24} aria-hidden />
          Add groceries
        </button>
      )}
    </section>
  )
}

function PantryRow({
  item,
  ingredient,
  today,
  open,
  onToggle,
  onRemove,
  level,
  staple,
  onStaple,
}: {
  item: PantryItem
  ingredient: Ingredient
  today: string
  open: boolean
  onToggle: () => void
  onRemove: () => void
  level: ReturnType<typeof effectiveSensitivity>
  staple: boolean
  onStaple: (on: boolean) => void
}) {
  const days = daysLeft(item.expiresOn, today)
  const status = expiryStatus(days)
  const { value, caption } = expiryLabel(days)
  const amount = amountLabel(item.qty, item.unit)
  const fraction = timeLeftFraction(item.expiresOn, today)
  const update = (changes: Partial<PantryItem>) => db.pantryItems.update(item.id!, changes)
  const panelId = `pantry-edit-${item.id}`

  return (
    <li className={`pantry-row ${status}`}>
      <button className="pantry-main" onClick={onToggle} aria-expanded={open} aria-controls={panelId}>
        <span className="days amount">
          <span className="days-num">{amount.value}</span>
          <span className="days-cap">{amount.caption}</span>
        </span>
        <span className="pantry-body">
          <span className="r-name">{ingredient.name}</span>
          <span className="r-nums">
            <span className="time-left">
              {value} {caption}
            </span>
            <span>{LOCATION_LABEL[item.location]}</span>
            <span>Use by {formatDate(item.expiresOn)}</span>
          </span>
          {level.level !== 'safe' && (
            <span className={`pantry-flag ${level.level}`}>
              {level.level === 'major' ? 'Major' : 'Light'} sensitivity
              {level.reasons.length > 0 && `: ${level.reasons.map((r) => TAG_LABEL[r].toLowerCase()).join(', ')}`}
            </span>
          )}
          {/* time left out of 21 days: full with 21 or more days to go, empty on the use-by date */}
          <span className="bar time-bar" aria-hidden title={`${Math.round(fraction * 100)}% of its time left`}>
            <span className="bar-fill" style={{ width: `${Math.round(fraction * 100)}%` }} />
          </span>
        </span>
      </button>
      <button className="pantry-x" aria-label={`Remove ${ingredient.name} from pantry`} onClick={onRemove}>
        <X size={20} aria-hidden />
      </button>

      {open && (
        <div className="pantry-edit" id={panelId}>
          <div className="field">
            <label htmlFor={`qty-${item.id}`}>Amount left ({item.unit})</label>
            <input
              id={`qty-${item.id}`}
              className="input"
              type="number"
              inputMode="decimal"
              min="0"
              step="any"
              defaultValue={item.qty}
              onChange={(e) => {
                const n = Number(e.target.value)
                if (e.target.value !== '' && n >= 0) update({ qty: n })
              }}
            />
          </div>
          <div className="field">
            <label htmlFor={`exp-${item.id}`}>Use by</label>
            <input
              id={`exp-${item.id}`}
              className="input"
              type="date"
              value={item.expiresOn}
              onChange={(e) => e.target.value && update({ expiresOn: e.target.value })}
            />
          </div>
          <div className="field">
            <label htmlFor={`loc-${item.id}`}>Stored in</label>
            <select
              id={`loc-${item.id}`}
              className="input"
              value={item.location}
              onChange={(e) => update({ location: e.target.value as StorageLocation })}
            >
              {Array.from(new Set([...locationsFor(ingredient), item.location])).map((l) => (
                <option key={l} value={l}>
                  {LOCATION_LABEL[l]}
                </option>
              ))}
            </select>
          </div>
          <label className="check">
            <input type="checkbox" checked={staple} onChange={(e) => onStaple(e.target.checked)} />
            Always keep some in (goes on your essentials list when it runs low)
          </label>
          <button className="btn-remove" onClick={onRemove}>
            Remove from pantry
          </button>
        </div>
      )}
    </li>
  )
}

/** The foods you always keep in, and how much counts as stocked. */
function StaplesSheet({ ingredients, onClose }: { ingredients: Ingredient[]; onClose: () => void }) {
  const staples = useLiveQuery(() => db.staples.toArray(), [])
  const byId = useMemo(() => new Map(ingredients.map((i) => [i.id!, i])), [ingredients])
  const [adding, setAdding] = useState<Ingredient | null>(null)
  return (
    <Sheet title="Always keep in" onClose={onClose}>
      <p className="hint">These go on your zero-prep essentials list when you have less than half the amount here.</p>
      <ul className="pick-list">
        {(staples ?? []).map((s) => (
          <li key={s.ingredientId}>
            <span>
              <strong>{byId.get(s.ingredientId)?.name ?? 'Unknown food'}</strong>
              <span className="hint"> keep {formatAmount(s.keepQty, s.unit)}</span>
            </span>
            <button type="button" className="btn-quiet" onClick={() => removeStaple(s.ingredientId)} aria-label={`Stop keeping ${byId.get(s.ingredientId)?.name}`}>
              Remove
            </button>
          </li>
        ))}
      </ul>
      <IngredientPicker
        label="Add a food"
        ingredients={ingredients}
        value={adding}
        onPick={async (food) => {
          const unit = defaultUnit(food)
          await setStaple({ ingredientId: food.id!, keepQty: unit === 'piece' ? 6 : unit === 'ml' ? 1000 : 500, unit })
          setAdding(null)
        }}
        onClear={() => setAdding(null)}
      />
    </Sheet>
  )
}
