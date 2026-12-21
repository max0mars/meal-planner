import { useMemo } from 'react'
import { useLiveQuery } from 'dexie-react-hooks'
import { db } from '../db'

/** The foods on your shopping run right now, so a scanned receipt can say which of its items you were waiting for. */
export function useShoppingFoodIds(): Set<string> {
  const run = useLiveQuery(() => db.shopRuns.where('status').equals('active').last(), [])
  return useMemo(() => new Set((run?.items ?? []).map((i) => i.ingredientId)), [run])
}
