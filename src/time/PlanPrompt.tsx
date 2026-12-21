import { useLiveQuery } from 'dexie-react-hooks'
import { Link } from 'react-router-dom'
import { db } from '../db'
import { addDays } from '../lib/expiry'
import { todayIso } from '../lib/pantry'
import { useSettings } from '../lib/useKitchenData'
import { dayBounds } from './blocks'
import { planOffer } from './planOffer'
import { useNow } from './useTimeline'

/**
 * A quiet offer on Now to plan tomorrow (in the evening) or today (when it is empty). It can be dismissed, and a day you
 * dismiss is not offered again.
 */
export default function PlanPrompt() {
  const settings = useSettings()
  const now = useNow()
  const today = todayIso(new Date(now))
  const planned = useLiveQuery(async () => {
    const { start } = dayBounds(today)
    const { end } = dayBounds(addDays(today, 1))
    const set = new Set<string>()
    for (const b of await db.blocks.where('start').between(start, end, true, false).toArray()) {
      set.add(new Date(b.start).toLocaleDateString('en-CA'))
    }
    return set
  }, [today])
  if (!settings || !planned) return null
  const offer = planOffer({ now, promptTime: settings.planPromptTime, dismissed: settings.planPromptDismissed, planned })
  if (!offer) return null
  const dismiss = () => db.settings.update('settings', { planPromptDismissed: [...(settings.planPromptDismissed ?? []).filter((d) => d >= today), offer.date] })
  return (
    <div className="prompt soft" role="group" aria-label={`Plan ${offer.label}`}>
      <p>{offer.label === 'tomorrow' ? 'Want to plan tomorrow? It takes about two minutes.' : 'Nothing planned today yet. Want to plan it?'}</p>
      <span className="eat-actions">
        <Link to={`/plan-day?date=${offer.date}`} className="btn-outline">
          Plan {offer.label}
        </Link>
        <button type="button" className="btn-quiet" onClick={dismiss}>
          Not now
        </button>
      </span>
    </div>
  )
}
