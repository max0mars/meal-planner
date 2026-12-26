import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { HashRouter } from 'react-router-dom'
import '@fontsource-variable/schibsted-grotesk'
import './index.css'
import App from './App.tsx'
import { mergeFoods } from './lib/mergeFoods'
import { seedIfEmpty } from './lib/seed'
import { moveCarryOver } from './time/taskEdit'
import { seedBases } from './lib/seedBases'
import { seedBaselineRecipes } from './lib/seedRecipes'

// Foods first (recipes refer to them by name), then the baseline recipes, then the bases, remixes and plates.
seedIfEmpty()
  .then(() => mergeFoods())
  .then(() => seedBaselineRecipes())
  .then(() => seedBases())
  .then(() => moveCarryOver())
  .finally(() => {
    createRoot(document.getElementById('root')!).render(
      <StrictMode>
        <HashRouter>
          <App />
        </HashRouter>
      </StrictMode>,
    )
  })
