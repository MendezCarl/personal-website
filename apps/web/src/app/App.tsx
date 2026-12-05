import { useState, type FC } from 'react'
import './styles/layout.css'
import type { Page } from './navigation'
import { SiteLayout } from '../components/layout/SiteLayout'
import { HomePage } from '../features/home/HomePage'
import { WorkPage } from '../features/work/WorkPage'
import { ExperiencesPage } from '../features/experiences/ExperiencesPage'
import { PhotosPage } from '../features/photos/PhotosPage'
import { EntriesPage } from '../features/entries/EntriesPage'

const pageComponents: Record<Page, FC> = {
  Home: HomePage,
  Work: WorkPage,
  Experiences: ExperiencesPage,
  Photos: PhotosPage,
  Entries: EntriesPage,
}

function App({ initialPage = 'Home', entriesPage }: { initialPage?: Page, entriesPage?: FC }) {
  const [page, setPage] = useState<Page>(initialPage)
  const PageComponent = page === 'Entries' && entriesPage ? entriesPage : pageComponents[page]

  return (
    <SiteLayout page={page} setPage={next => {
      if (next === page || window.dispatchEvent(new Event('journal-before-navigate', { cancelable: true }))) setPage(next)
    }}>
      <PageComponent />
    </SiteLayout>
  )
}

export default App
