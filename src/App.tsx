import { useEffect, type ComponentType } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { CalendarDays, Settings as SettingsIcon, Sun, Utensils } from 'lucide-react'
import './App.css'
import BatchSetup from './pages/BatchSetup'
import Cook from './pages/Cook'
import CookMode from './pages/CookMode'
import Food from './pages/Food'
import Ingredients from './pages/Ingredients'
import Kitchen from './pages/Kitchen'
import Meals from './pages/Meals'
import NightCheck from './pages/NightCheck'
import RecipeDetail from './pages/RecipeDetail'
import RecipeEditor from './pages/RecipeEditor'
import Recipes from './pages/Recipes'
import Settings from './pages/Settings'
import Shop from './pages/Shop'
import Today from './pages/Today'
import Week from './pages/Week'
import TimeInsights from './pages/TimeInsights'
import Inbox from './pages/Inbox'
import Routines from './pages/Routines'
import CaptureButton from './time/CaptureButton'
import CalendarSync from './time/CalendarSync'
import Reminders from './time/Reminders'
import Keyboard from './components/Keyboard'
import { setDevice } from './lib/device'
import { todayIso } from './lib/pantry'
import { useSettings } from './lib/useKitchenData'
import { useWall } from './lib/useWall'
import { ensureWeeklyBatches } from './lib/weeklyBatch'
import { useNow } from './time/useTimeline'

interface Tab {
  path: string
  label: string
  Icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>
  /** Other screens that belong to this tab, so it stays lit on them. */
  also?: string[]
}

/** Four places. The day comes first, and everything about food is in one of them. */
const TABS: Tab[] = [
  { path: '/today', label: 'Today', Icon: Sun, also: ['/check'] },
  { path: '/week', label: 'Week', Icon: CalendarDays },
  { path: '/food', label: 'Food', Icon: Utensils, also: ['/meals', '/kitchen', '/cook', '/shop', '/recipes', '/ingredients'] },
  { path: '/settings', label: 'Settings', Icon: SettingsIcon, also: ['/inbox', '/routines', '/time-insights'] },
]

const FOOD: { path: string; label: string }[] = [
  { path: '/food', label: 'Eat now' },
  { path: '/meals', label: 'Usual week' },
  { path: '/kitchen', label: 'Kitchen' },
  { path: '/cook', label: 'Cook' },
  { path: '/shop', label: 'Shop' },
]

/** Opening /display once makes this device a wall screen, so the address in the Pi guide keeps working. */
function WallScreen() {
  useEffect(() => setDevice({ wall: true }), [])
  return <Navigate to="/today" replace />
}

/** Keeps the weekly cook on the calendar for the coming days. */
function useWeeklyCook() {
  const today = todayIso(new Date(useNow()))
  const settings = useSettings()
  const ready = settings != null
  const key = JSON.stringify([settings?.weeklyBatch, settings?.dayHours])
  const times = JSON.stringify(settings?.mealTimes)
  useEffect(() => {
    if (ready) ensureWeeklyBatches(today, JSON.parse(times)).catch(() => undefined)
  }, [ready, today, key, times])
}

export default function App() {
  const { pathname } = useLocation()
  useWall()
  useWeeklyCook()
  const isActive = (t: Tab) => [t.path, ...(t.also ?? [])].some((p) => pathname === p || pathname.startsWith(`${p}/`))
  return (
    <div className="app">
      <Reminders />
      <main className={pathname === '/week' || pathname === '/meals' ? 'content wide' : 'content'}>
        {FOOD.some((f) => f.path === pathname) && (
          <nav className="filters food-nav" aria-label="Food">
            {FOOD.map((f) => (
              <Link key={f.path} to={f.path} className={f.path === pathname ? 'on' : ''} aria-current={f.path === pathname ? 'page' : undefined}>
                {f.label}
              </Link>
            ))}
          </nav>
        )}
        <Routes>
          <Route path="/" element={<Navigate to="/now" replace />} />
          <Route path="/today" element={<Today />} />
          <Route path="/week" element={<Week />} />
          <Route path="/check" element={<NightCheck />} />
          <Route path="/food" element={<Food />} />
          <Route path="/meals" element={<Meals />} />
          <Route path="/kitchen" element={<Kitchen />} />
          <Route path="/cook" element={<Cook />} />
          <Route path="/cook/batch" element={<BatchSetup />} />
          <Route path="/cook/batch/:id/cook" element={<CookMode />} />
          <Route path="/shop" element={<Shop />} />
          <Route path="/display" element={<WallScreen />} />
          <Route path="/inbox" element={<Inbox />} />
          <Route path="/time-insights" element={<TimeInsights />} />
          <Route path="/routines" element={<Routines />} />
          <Route path="/recipes" element={<Recipes />} />
          <Route path="/recipes/new" element={<RecipeEditor />} />
          <Route path="/recipes/:id" element={<RecipeDetail />} />
          <Route path="/recipes/:id/edit" element={<RecipeEditor />} />
          <Route path="/ingredients" element={<Ingredients />} />
          <Route path="/settings" element={<Settings />} />
          {/* where things used to be */}
          <Route path="/now" element={<Navigate to="/today" replace />} />
          <Route path="/plan-day" element={<Navigate to="/today" replace />} />
          <Route path="/pantry" element={<Navigate to="/kitchen" replace />} />
          <Route path="/plan" element={<Navigate to="/week" replace />} />
          <Route path="/shopping" element={<Navigate to="/shop" replace />} />
          <Route path="/leftovers" element={<Navigate to="/kitchen" replace />} />
          <Route path="*" element={<Navigate to="/today" replace />} />
        </Routes>
      </main>
      <CalendarSync />
      {!/\/cook\/batch\/[^/]+\/cook$|^\/(today|week|check)$/.test(pathname) && <CaptureButton />}
      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) => (
          <Link key={t.path} to={t.path} className={isActive(t) ? 'tab active' : 'tab'} aria-current={isActive(t) ? 'page' : undefined}>
            <t.Icon size={24} aria-hidden />
            {t.label}
          </Link>
        ))}
      </nav>
      <Keyboard />
    </div>
  )
}
