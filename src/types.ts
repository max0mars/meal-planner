export type Sensitivity = 'safe' | 'light' | 'major'
export type Unit = 'g' | 'ml' | 'tbsp' | 'tsp' | 'cup' | 'piece'
export type StorageLocation = 'fridge' | 'freezer' | 'pantry'

export interface Ingredient {
  id?: number
  name: string
  aliases: string[]
  category: string
  /** Allergen / intolerance categories (see src/data/tags.ts). */
  tags: string[]
  /** Default shelf life in days from purchase, per storage location. */
  shelfLifeDays: Partial<Record<StorageLocation, number>>
  kcalPer100g: number
  proteinPer100g: number
  sensitivity: Sensitivity
  /** Max share of a recipe's total ingredient weight (0-1) before a light-sensitivity item excludes the recipe. */
  /** A limit for this food alone. When missing, the default limit from Settings applies. */
  lightThresholdPct?: number
  /** USDA FoodData Central id, when seeded from USDA. */
  usdaId?: number
  /** Typical weight of one piece (an egg, a clove of garlic, a slice of bread). */
  gramsPerPiece?: number
  /** Grams per millilitre, for converting cups/tbsp/tsp. Falls back to a category default. */
  gramsPerMl?: number
  /** True for foods you added yourself. Only these can be renamed or deleted. */
  custom?: boolean
  /** The product's barcode (EAN-13), when the food was added by scanning it. */
  barcode?: string
}

/** Your sensitivity level for a whole category (e.g. gluten = major). Missing row = safe. */
export interface TagSensitivity {
  tag: string
  sensitivity: Sensitivity
}

export interface PantryItem {
  id?: number
  ingredientId: number
  qty: number
  unit: Unit
  purchasedOn: string // ISO date
  expiresOn: string // ISO date; defaults to purchasedOn + shelf life, overridable
  location: StorageLocation
}

export interface RecipeIngredient {
  /** The food. On a flexible line, the default choice. */
  ingredientId: number
  qty: number
  unit: Unit
  /** The recipe works without it. Left out when it is not safe for you (see src/lib/flexible.ts). */
  optional?: boolean
  /** Flexible line: these foods can be used instead of the default. */
  anyOf?: number[]
  /** Flexible line: any food in this category (an id from src/data/categories.ts, such as "meat") can be used. */
  anyCategory?: string
  /** What a flexible line is called, such as "Meat" or "Pasta sauce". */
  label?: string
  /** On a flexible line: you picked `ingredientId` yourself, so it is used as it is rather than chosen for you. */
  picked?: boolean
  /** On an optional line: you make it without this, so it is left out of calories, shopping and the pantry check. */
  leftOut?: boolean
}

export interface Recipe {
  id?: number
  title: string
  servings: number
  /** How many servings you actually eat in one meal (calibrated over time). */
  servingsPerMeal: number
  ingredients: RecipeIngredient[]
  steps: string[]
  estMinutes: number
  actualMinutesHistory: number[]
  /** Where the recipe came from (a web address), shown as a link. */
  source?: string
  /** Set on baseline recipes that shipped with the app, so they are never added twice. */
  seedId?: string
  /** A rough kind of dish, such as Beef or Dessert. */
  category?: string
  /** True while servings is the app's guess (imported recipes) rather than a number you or the recipe gave. */
  servingsEstimated?: boolean
  /** True while stMinutes is the app's placeholder (imported recipes) rather than a time the recipe gave. */
  timeEstimated?: boolean
  /** One plain-English sentence about the dish, so a name you don't know still tells you what it is. */
  description?: string
  /** Where the dish comes from, such as "British" or "Dutch". */
  cuisine?: string
  /** Your verdict. A disliked recipe is never suggested by the planner. */
  rating?: 'like' | 'dislike'
  /**
   * Only on data from an earlier version, which saved a meal of plain foods as a hidden recipe. Those are moved onto their
   * meals (`MealPlanEntry.foods`) when the app starts, and the recipe deleted.
   */
  adhoc?: boolean
  /**
   * What the recipe is for in the eat-when-you-can model: a big forgiving batch (`base`), a quick way to eat a base's
   * portions (`remix`), or something you put together with no cooking (`plate`). Missing for library recipes.
   */
  role?: RecipeRole
  /** How much it takes out of you: 1 is "barely anything", 3 is "a real cooking session". */
  effort?: 1 | 2 | 3
  /** Minutes of hands-on work. `estMinutes` is the whole time, including oven or simmering time you can walk away from. */
  activeMinutes?: number
  /** How many days the cooked food keeps in the fridge. */
  keepsDays?: number
  /** The cooked food freezes well. */
  freezes?: boolean
  /** On a remix: the base it turns into something else. */
  baseRecipeId?: number
  /** On a remix: how many portions of the base one meal uses. */
  portionsUsed?: number
  /** On a remix, the base's seedId as shipped, so the link can be made on each install. */
  baseSeedId?: string
}

export type RecipeRole = 'base' | 'remix' | 'plate'

export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack'

/** What a meal slot is for when no recipe has been chosen: eat leftovers, eat out, something quick, or let the planner choose. */
export type SlotConstraint = 'leftovers' | 'out' | 'quick' | 'any'

export interface MealPlanEntry {
  id?: number
  date: string
  slot: MealSlot
  /** Missing while the slot is a constraint that has not been filled yet, when you are eating out, or for a meal of plain foods. */
  recipeId?: number
  /**
   * A meal of plain foods, with no recipe ("3 eggs, a slice of toast and an apple"): each food and how much of it, for
   * this one meal. Set instead of `recipeId`.
   */
  foods?: RecipeIngredient[]
  /** Eating out: the calories and protein you say it had, when you know or can guess. */
  outKcal?: number
  outProtein?: number
  servingsPlanned: number
  status: 'planned' | 'cooked' | 'skipped'
  /** What you asked for. Kept after the planner fills the slot, so planning again keeps it. */
  constraint?: SlotConstraint
  /** When you eat this meal (HH:MM), if not the usual time for the slot. */
  eatAt?: string
  /** Set when the meal this was eaten as leftovers from was deleted, so it now needs cooking itself. Cleared when you change or dismiss it. */
  cookDeleted?: boolean
  /** What making this meal took from the pantry, so Undo can put it back. */
  usedPantry?: UsedPantry[]
  /**
   * Foods (ingredient ids) you are borrowing for this meal, from a shared fridge: they count towards its calories, but
   * are never taken from your pantry or put on your shopping list. Only ever set by you.
   */
  borrowed?: number[]
}

/** One pantry item that making a meal took food from. */
export interface UsedPantry {
  id: number
  /** How much was taken, in the item's own unit. */
  took: number
  /** The item as it was before, so it can be put back if it was used up and removed. */
  before: PantryItem
}

/** A grocery trip, placed before, between or after the day's meals. */
export interface Trip {
  id?: number
  date: string
  /** The meal it comes after, or 'start' for before the first meal of the day. */
  after: MealSlot | 'start'
  time: string
  note?: string
}

/** Cooked food waiting to be eaten, counted in portions. */
export interface Leftover {
  id?: number
  /** The recipe it was cooked from, when there is one. */
  recipeId?: number
  /** What it is called, such as "Big-pot chili". Falls back to the recipe's title. */
  name?: string
  /** The batch cook it came from. */
  batchId?: number
  /** Portions still there. */
  servingsLeft: number
  /** Portions there were when it was put away. */
  portionsTotal?: number
  cookedOn: string
  /** Eat by this day. */
  expiresOn: string
  /** Where it is. Missing on older data, which means the fridge. */
  location?: 'fridge' | 'freezer'
}

/** What kind of eating a log entry records. */
export type MealLogKind = 'portion' | 'recipe' | 'plate' | 'foods' | 'out'

export interface MealLog {
  id?: number
  date: string
  /** When you ate (ISO date and time). */
  at?: string
  kind?: MealLogKind
  /** What it was, in words, such as "Chili nachos". */
  label?: string
  recipeId?: number
  leftoverId?: number
  servingsEaten: number
  kcal: number
  protein: number
  flareUp?: boolean
  /** What eating it took from the kitchen, so Undo can put it back: pantry food and portions. */
  usedPantry?: UsedPantry[]
  usedPortions?: { id: number; took: number; before: Leftover }[]
}

/** A big cook you plan to do once, which covers a few days of eating. */
export interface Batch {
  id?: number
  recipeId: number
  /** Portions to cook. */
  portions: number
  /** Days of eating it is meant to cover. */
  coastDays: number
  /** The day you mean to cook it. Missing means "whenever I have the energy", which is never late. */
  plannedFor?: string
  status: 'planned' | 'cooked' | 'dropped'
  /** Remixes (recipe ids) for the days after the first, in order. */
  remixPlan: number[]
  createdOn: string
  cookedOn?: string
}

/** A food you like to always have in, and how much counts as "stocked". */
export interface Staple {
  ingredientId: number
  keepQty: number
  unit: Unit
}

export type RestockTier = 'essentials' | 'mini' | 'batch'

export interface ShopRunItem {
  ingredientId: number
  /** How much to buy, in grams. */
  grams: number
  /** Show the amount in pieces ("6 eggs"). */
  allPieces?: boolean
  /** Why it is on the list: "Keep stocked", "For Big-pot chili". */
  reasons: string[]
  /** It goes off within a few days, so buy only what is shown and use it first. */
  useFirst: boolean
  checked: boolean
}

/** A shopping list as it was when you chose a restock tier. It does not change under you while you shop. */
export interface ShopRun {
  id?: number
  tier: RestockTier
  createdOn: string
  status: 'active' | 'done'
  items: ShopRunItem[]
  /** The batch a Batch Cook Run is for. */
  batchId?: number
}

export interface Settings {
  id: 1
  kcalTarget: number
  proteinTarget: number
  /** Default light-sensitivity cap as a share of recipe weight. */
  defaultLightThresholdPct: number
  /** Combined cap across all light-sensitivity ingredients in one recipe. */
  combinedLightCapPct: number
  leftoverShelfLifeDays: number
  /** Which release of the baseline recipe set has been added, so deleted recipes are not brought back. */
  baselineRecipesVersion?: number
  /** Every starter recipe ever added, including ones since deleted, so a deleted recipe never comes back. */
  baselineSeedIds?: string[]
  /** Which meals of the day you plan, such as lunch and dinner. */
  planSlots?: MealSlot[]
  /** The usual time you eat each meal (HH:MM). */
  mealTimes?: Record<MealSlot, string>
  /** A recipe counts as quick if it takes this many minutes or fewer. */
  quickMinutes?: number
  /** Whether the planner leans towards your chosen cuisines. True whenever `preferredCuisines` has any. Kept for older installs. */
  preferFamiliar?: boolean
  /** The regions of cuisine the planner leans towards, such as "British & Irish" (see CUISINE_REGIONS). Empty means every cuisine is treated equally. */
  preferredCuisines?: string[]
  /** Whether times are shown as 6:30 PM or 18:30. They are always stored as HH:MM. */
  timeFormat?: '12h' | '24h'
  /** How many times a day you usually eat a proper portion of something. Used to count "days of food ready". */
  portionsPerDay?: number
  /** How many days a batch cook usually covers. */
  coastDays?: number
  /** Show calories and protein against your targets. Off unless you turn it on. */
  showNutrition?: boolean
  /** After this many hours without logging anything, Now gently puts the easiest option first. 0 is off. */
  eatNudgeHours?: number
  /** You have been through the first-run setup (or skipped it). */
  onboarded?: boolean
  /** Which release of the bases, remixes and plates has been added, and every one ever added (see seedBases.ts). */
  basesVersion?: number
  baseSeedIds?: string[]
}
