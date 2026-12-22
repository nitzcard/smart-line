import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nProvider } from './i18n/I18n'
import { warmEngine } from './lib/engine'
import { keepInstallPrompt } from './lib/install'
import { registerServiceWorker } from './lib/pwa'
import { queryClient } from './lib/queries'
import { router } from './router'
import { flickerInStep } from './ui/flickerInStep'
import './styles/global.css'

// After a deploy, an open page may ask for old hashed chunks the server no longer has (it answers index.html).
// Reload once to pick up the new version.
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault()
  if (sessionStorage.getItem('reloaded')) return
  sessionStorage.setItem('reloaded', '1')
  window.location.reload()
})

warmEngine()
registerServiceWorker()
keepInstallPrompt()
flickerInStep()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>,
)
