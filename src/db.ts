import Dexie, { type EntityTable } from 'dexie'
import dexieCloud from 'dexie-cloud-addon'
import { newId } from './lib/ids'
import { DEFAULT_SETTINGS } from './lib/settings'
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

export { DEFAULT_SETTINGS, withDefaults, type ResolvedSettings } from './lib/settings'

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
