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

// After a deploy, an open page may ask for old hashed chunks the server no longer has (it answers index.html).
// Reload once to pick up the new version.
window.addEventListener('vite:preloadError', (e) => {
  e.preventDefault()
  if (sessionStorage.getItem('reloaded')) return
  sessionStorage.setItem('reloaded', '1')
  window.location.reload()
})

// A long press on a touch screen opens no browser menu ("Open in new tab", "Copy link", "Save image"), as in a
// native app; text fields keep theirs (paste). The map's own long press (MapView) still opens its point menu. A
// mouse's right-click keeps the browser's menu.
let lastPointer = ''
window.addEventListener('pointerdown', (e) => (lastPointer = e.pointerType), { capture: true, passive: true })
window.addEventListener('contextmenu', (e) => {
  const type = (e as PointerEvent).pointerType || lastPointer
  if (type !== 'touch' && type !== 'pen') return
  if ((e.target as Element | null)?.closest?.('input, textarea, [contenteditable]')) return
  e.preventDefault()
})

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
