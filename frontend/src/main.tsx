import '@fontsource-variable/inter'
import '@xyflow/react/dist/style.css'
import { QueryClientProvider } from '@tanstack/react-query'
import { RouterProvider } from '@tanstack/react-router'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'

import { queryClient } from './query'
import { router } from './router'
import { ThemeProvider, initTheme } from './theme'
import './styles.css'

// Apply the persisted appearance before the first paint so there is no flash.
initTheme()

const container = document.getElementById('root')
if (!container) throw new Error('#root not found')

createRoot(container).render(
  <StrictMode>
    <ThemeProvider>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ThemeProvider>
  </StrictMode>,
)
