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
import './styles/global.css'

warmEngine()
registerServiceWorker()
keepInstallPrompt()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <I18nProvider>
        <RouterProvider router={router} />
      </I18nProvider>
    </QueryClientProvider>
  </StrictMode>,
)
