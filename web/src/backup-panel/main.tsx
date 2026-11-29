import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { I18nextProvider } from 'react-i18next'

import { App } from './App'
import { initializeLanguage, panelI18n } from './i18n'

import './panel.css'

const client = new QueryClient({
  defaultOptions: { queries: { retry: false, staleTime: 10_000 } },
})

await initializeLanguage()
const root = document.querySelector('#root')
if (!root) throw new Error('Missing panel root')
createRoot(root).render(
  <StrictMode>
    <I18nextProvider i18n={panelI18n}>
      <QueryClientProvider client={client}>
        <App />
      </QueryClientProvider>
    </I18nextProvider>
  </StrictMode>
)
