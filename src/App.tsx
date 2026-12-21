import type { ComponentType } from 'react'
import { Link, Navigate, Route, Routes, useLocation } from 'react-router-dom'
import { ChefHat, Refrigerator, ShoppingBasket, Utensils } from 'lucide-react'
import './App.css'
import BatchSetup from './pages/BatchSetup'
import Display from './pages/Display'
import Cook from './pages/Cook'
import CookMode from './pages/CookMode'
import Ingredients from './pages/Ingredients'
import Kitchen from './pages/Kitchen'
import Now from './pages/Now'
import RecipeDetail from './pages/RecipeDetail'
import RecipeEditor from './pages/RecipeEditor'
import Recipes from './pages/Recipes'
import Settings from './pages/Settings'
import Shop from './pages/Shop'
import PlanDay from './pages/PlanDay'
import TimeInsights from './pages/TimeInsights'
import Inbox from './pages/Inbox'
import Routines from './pages/Routines'
import CaptureButton from './time/CaptureButton'
import CalendarSync from './time/CalendarSync'

interface Tab {
  path: string
  label: string
  Icon: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>
  /** Other screens that belong to this tab, so it stays lit on them. */
  also?: string[]
}

/** Four places, each answering one question: what can I eat, what do I have, what do I cook, what do I buy. */
const TABS: Tab[] = [
  { path: '/now', label: 'Now', Icon: Utensils, also: ['/settings', '/ingredients', '/inbox', '/routines', '/time-insights', '/plan-day'] },
  { path: '/kitchen', label: 'Kitchen', Icon: Refrigerator },
  { path: '/cook', label: 'Cook', Icon: ChefHat, also: ['/recipes'] },
  { path: '/shop', label: 'Shop', Icon: ShoppingBasket },
]

export default function App() {
  const { pathname } = useLocation()
  const isActive = (t: Tab) => [t.path, ...(t.also ?? [])].some((p) => pathname === p || pathname.startsWith(`${p}/`))
  return (
    <div className="app">
      <main className="content">
        <Routes>
          <Route path="/" element={<Navigate to="/now" replace />} />
          <Route path="/now" element={<Now />} />
          <Route path="/kitchen" element={<Kitchen />} />
          <Route path="/cook" element={<Cook />} />
          <Route path="/cook/batch" element={<BatchSetup />} />
          <Route path="/cook/batch/:id/cook" element={<CookMode />} />
          <Route path="/shop" element={<Shop />} />
          <Route path="/display" element={<Display />} />
          <Route path="/plan-day" element={<PlanDay />} />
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
          <Route path="/today" element={<Navigate to="/now" replace />} />
          <Route path="/pantry" element={<Navigate to="/kitchen" replace />} />
          <Route path="/plan" element={<Navigate to="/cook" replace />} />
          <Route path="/shopping" element={<Navigate to="/shop" replace />} />
          <Route path="/leftovers" element={<Navigate to="/kitchen" replace />} />
          <Route path="*" element={<Navigate to="/now" replace />} />
        </Routes>
      </main>
      <CalendarSync />
      {!/\/cook\/batch\/[^/]+\/cook$|^\/display$/.test(pathname) && <CaptureButton />}
      {pathname !== '/display' && (
      <nav className="tabbar" aria-label="Main">
        {TABS.map((t) => (
          <Link key={t.path} to={t.path} className={isActive(t) ? 'tab active' : 'tab'} aria-current={isActive(t) ? 'page' : undefined}>
            <t.Icon size={24} aria-hidden />
            {t.label}
          </Link>
        ))}
      </nav>
      )}
    </div>
  )
}
