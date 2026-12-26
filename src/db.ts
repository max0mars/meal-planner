import Dexie, { type EntityTable } from 'dexie'
import dexieCloud from 'dexie-cloud-addon'
import { DEFAULT_REGIONS, normalizeRegions } from './lib/cuisine'
import { newId } from './lib/ids'
import type { Ack, InboxItem, LooseTask, Routine, TimeBlock, WeekTemplate } from './time/types'
import type {
  Batch,
  Ingredient,
  Leftover,
  MealLog,
  MealPlan,
  PantryItem,
  Recipe,
  Settings,
  ShopRun,
  Staple,
  TagSensitivity,
  UsualMeal,
} from './types'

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

/** Tables whose rows get an `updatedAt` stamp, and whose `id` is filled in when a row is added without one. */
export const SYNCED_TABLES = ['ingredients', 'pantryItems', 'recipes', 'leftovers', 'mealLogs', 'batches', 'shopRuns', 'staples', 'tagSensitivities', 'settings', 'blocks', 'inbox', 'routines', 'tasks', 'acks', 'usualMeals', 'mealPlans', 'weekTemplates'] as const

/** The app's database. The name changed when ids became strings: Dexie cannot change a primary key in an upgrade, so this is a fresh database. */
export const DB_NAME = 'meal-planner-2'
/** The database the app used before string ids. It is left untouched; Settings offers to delete it. */
export const OLD_DB_NAME = 'meal-planner'

export class MealPlannerDB extends Dexie {
  ingredients!: EntityTable<Ingredient, 'id'>
  pantryItems!: EntityTable<PantryItem, 'id'>
  recipes!: EntityTable<Recipe, 'id'>
  leftovers!: EntityTable<Leftover, 'id'>
  mealLogs!: EntityTable<MealLog, 'id'>
  settings!: EntityTable<Settings, 'id'>
  tagSensitivities!: EntityTable<TagSensitivity, 'tag'>
  batches!: EntityTable<Batch, 'id'>
  staples!: EntityTable<Staple, 'ingredientId'>
  shopRuns!: EntityTable<ShopRun, 'id'>
  blocks!: EntityTable<TimeBlock, 'id'>
  inbox!: EntityTable<InboxItem, 'id'>
  routines!: EntityTable<Routine, 'id'>
  tasks!: EntityTable<LooseTask, 'id'>
  acks!: EntityTable<Ack, 'id'>
  usualMeals!: EntityTable<UsualMeal, 'id'>
  mealPlans!: EntityTable<MealPlan, 'id'>
  weekTemplates!: EntityTable<WeekTemplate, 'id'>

  /** `cloud` turns on sync with Dexie Cloud (see src/lib/cloud.ts). Only the app's own database uses it. */
  constructor(name = DB_NAME, opts: { cloud?: string } = {}) {
    super(name, opts.cloud ? { addons: [dexieCloud] } : undefined)
    this.version(1).stores({
      ingredients: 'id, name, *aliases, category, sensitivity, *tags, barcode, updatedAt',
      pantryItems: 'id, ingredientId, expiresOn, updatedAt',
      recipes: 'id, title, seedId, updatedAt',
      leftovers: 'id, recipeId, expiresOn, batchId, updatedAt',
      mealLogs: 'id, date, at, updatedAt',
      settings: 'id',
      tagSensitivities: 'tag',
      batches: 'id, status, recipeId, updatedAt',
      staples: 'ingredientId',
      shopRuns: 'id, status, updatedAt',
    })
    // v2: the time blocks of the day plan (spec: time foundation). Meals on the timeline are derived, never stored here.
    this.version(2).stores({ blocks: 'id, start, updatedAt' })
    // v3: the capture inbox and routines
    this.version(3).stores({ inbox: 'id, status, createdAt, updatedAt', routines: 'id, active, updatedAt' })
    // v4: loose tasks (their times are worked out, never stored), reminders tapped away, and the usual week of meals
    this.version(4).stores({ tasks: 'id, date, status, updatedAt', acks: 'id, at', usualMeals: 'id', mealPlans: 'id, date', weekTemplates: 'id' })
    for (const name of SYNCED_TABLES) {
      const table = this.table(name)
      table.hook('creating', (key, obj: { id?: string; updatedAt?: number }) => {
        obj.updatedAt ??= Date.now() // a restored backup keeps the times it was saved with
        // Returning the key (rather than setting obj.id) is what lets the sync add-on see it
        if (table.schema.primKey.keyPath === 'id' && key == null && obj.id == null) return newId()
      })
      table.hook('updating', () => ({ updatedAt: Date.now() }))
    }
    // Everything you enter syncs. Nothing needs to stay on one device: seed data has the same ids everywhere, so it merges.
    // Without a cloud address the app works exactly as before.
    if (opts.cloud) this.cloud.configure({ databaseUrl: opts.cloud, requireAuth: false })
  }
}

export const db = new MealPlannerDB(DB_NAME, { cloud: (import.meta.env.VITE_DEXIE_CLOUD_URL as string | undefined) || undefined })

export async function ensureSettings(database: MealPlannerDB = db): Promise<Settings> {
  const existing = await database.settings.get('settings')
  if (existing) return existing
  await database.settings.put(DEFAULT_SETTINGS)
  return DEFAULT_SETTINGS
}
