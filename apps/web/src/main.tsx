import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './app/styles/global.css'
import App from './app/App.tsx'

const root = createRoot(document.getElementById('root')!)

// A local, memory-only prototype. Vite removes this branch from production builds.
if (import.meta.env.DEV && window.location.pathname === '/__journal-preview') {
  void import('./features/journal-editor/JournalPreview.tsx').then(({ JournalPreview }) => {
    root.render(<StrictMode><App initialPage="Entries" entriesPage={JournalPreview} /></StrictMode>)
  })
} else {
  root.render(<StrictMode><App /></StrictMode>)
}
