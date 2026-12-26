import type { Settings } from '../types'
import { DEFAULT_REGIONS, normalizeRegions } from './cuisine'

export const DEFAULT_SETTINGS: Settings = {
  id: 'settings',
  kcalTarget: 3000,
  proteinTarget: 150,
  defaultLightThresholdPct: 0.15,
  combinedLightCapPct: 0.25,
  leftoverShelfLifeDays: 4,
  planSlots: ['lunch', 'dinner'],
  mealTimes: { breakfast: '08:00', lunch: '12:30', dinner: '18:30', snack: '15:30' },
  quickMinutes: 30,
  preferFamiliar: true,
  preferredCuisines: DEFAULT_REGIONS,
  timeFormat: '12h',
  portionsPerDay: 2,
  coastDays: 3,
  showNutrition: false,
  eatNudgeHours: 0,
}

/** Settings after defaults: the fields added in later versions are always present. */
export type ResolvedSettings = Settings &
  Required<Pick<Settings, 'mealTimes' | 'quickMinutes' | 'preferFamiliar' | 'preferredCuisines' | 'timeFormat' | 'portionsPerDay' | 'coastDays' | 'showNutrition' | 'eatNudgeHours'>>

/** Stored settings with any newer fields filled in from the defaults, so old installs keep working. */
export function withDefaults(stored?: Settings | null): ResolvedSettings {
  const merged = { ...DEFAULT_SETTINGS, ...(stored ?? {}) }
  // a saved set of meal times that is missing one (from an older version) keeps the usual time for that meal
  // An install from before the cuisine setting had the on/off switch: on becomes the usual western regions, off becomes none.
  // One that saved single cuisines ("Italian") has them as their regions now.
  const preferredCuisines = stored?.preferredCuisines ? normalizeRegions(stored.preferredCuisines) : stored?.preferFamiliar === false ? [] : DEFAULT_REGIONS
  return {
    ...merged,
    preferredCuisines,
    preferFamiliar: preferredCuisines.length > 0,
    mealTimes: { ...DEFAULT_SETTINGS.mealTimes!, ...(stored?.mealTimes ?? {}) },
  } as ResolvedSettings
}
