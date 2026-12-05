import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/styles/global.css'
import App from './app/App.tsx'

const root = createRoot(document.getElementById('root')!)

// The private editor has no public navigation link. Its API enforces owner access.
// The separate memory-only preview remains development-only.
if (window.location.pathname === '/frontend' || window.location.pathname === '/frontend/') {
  void import('./features/journal-editor/JournalEditor.tsx').then(({ JournalEditor }) => {
    root.render(<StrictMode><App initialPage="Entries" entriesPage={JournalEditor} /></StrictMode>)
  })
} else if (import.meta.env.DEV && window.location.pathname === '/__journal-preview') {
  void import('./features/journal-editor/JournalPreview.tsx').then(({ JournalPreview }) => {
    root.render(<StrictMode><App initialPage="Entries" entriesPage={JournalPreview} /></StrictMode>)
  })
} else {
  root.render(<StrictMode><App /></StrictMode>)
}
