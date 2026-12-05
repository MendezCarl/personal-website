import { useState, type ReactNode } from 'react'
import type { Page } from '../../app/navigation'
import { useTheme } from '../../hooks/useTheme'
import { LocalTime } from '../LocalTime'
import { Sidebar } from './Sidebar'

export function SiteLayout({ page, setPage, children }: {
  page: Page
  setPage: (page: Page) => void
  children: ReactNode
}) {
  const { dark, toggleTheme } = useTheme()
  const [sidebarOpen, setSidebarOpen] = useState(false)

  return (
    <div className={`layout${dark ? ' dark' : ''}`}>
      <Sidebar page={page} setPage={setPage} dark={dark} onToggleDark={toggleTheme} open={sidebarOpen} onClose={() => setSidebarOpen(false)} />
      <button className="menuToggle" onClick={() => setSidebarOpen(s => !s)} aria-label="Toggle navigation menu">
        ☰
      </button>
      <div className="contentArea">
        <main className="main">
          <div className="pageContainer">
            <h1 className="siteName">Carlos Mendez</h1>
            <p className="pageTitle"><LocalTime /></p>
            {children}
          </div>
        </main>
        <footer className="footer">
          <div className="footerInner">
            <p>&copy; 2026 Carlos Mendez</p>
          </div>
        </footer>
      </div>
    </div>
  )
}
