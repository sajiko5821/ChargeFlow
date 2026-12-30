import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import App from './App.tsx'
import { I18nProvider } from './i18n/I18nContext.tsx'
import { logger } from './utils/logger'

logger.info('app', `ChargeFlow ${__APP_VERSION__} starting`, {
  version: __APP_VERSION__,
})

window.addEventListener('error', (event) => {
  logger.error(
    'app',
    'Uncaught runtime error',
    {
      filename: event.filename || undefined,
      lineno: event.lineno || undefined,
      colno: event.colno || undefined,
    },
    event.error ?? event.message
  )
})

window.addEventListener('unhandledrejection', (event) => {
  logger.error('app', 'Unhandled promise rejection', undefined, event.reason)
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <App />
    </I18nProvider>
  </StrictMode>,
)
