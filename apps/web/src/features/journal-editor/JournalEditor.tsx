import { useEffect, useRef, useState } from 'react'
import { JournalPreview } from './JournalPreview'
import { newCanvas, validateCanvas, type LocalDraft } from './canvas'
import { editorRequest, saveDraft, EditorAPIError, type DraftIndex, type DraftRecord } from './editorApi'

export function JournalEditor() {
  const [index, setIndex] = useState<DraftIndex | null>(null)
  const [error, setError] = useState('')
  const [loginRequired, setLoginRequired] = useState(false)
  const [active, setActive] = useState<{ key: string; draft: LocalDraft; saved: boolean } | null>(null)
  const metadata = useRef({ id: null as string | null, version: 0, folders_etag: '' })

  async function load() {
    try {
      await editorRequest('auth/session')
      setIndex(await editorRequest<DraftIndex>('editor/entries'))
      setLoginRequired(false); setError('')
    } catch (error) {
      setLoginRequired(error instanceof EditorAPIError && error.status === 401)
      setError(error instanceof Error ? error.message : 'Unable to load drafts.')
    }
  }
  useEffect(() => {
    let mounted = true
    void editorRequest<DraftIndex>('editor/entries').then(data => {
      if (mounted) { setIndex(data); setLoginRequired(false); setError('') }
    }).catch(error => {
      if (mounted) {
        setLoginRequired(error instanceof EditorAPIError && error.status === 401)
        setError(error instanceof Error ? error.message : 'Unable to load drafts.')
      }
    })
    return () => { mounted = false }
  }, [])

  async function open(id: string) {
    try {
      const record = await editorRequest<DraftRecord>(`editor/entries/${id}`)
      if (!record.document) throw new Error('This entry has no saved draft yet.')
      validateCanvas(record.document)
      metadata.current = { id, version: record.version, folders_etag: record.folders_etag }
      setActive({ key: id, draft: record, saved: true }); setError('')
    } catch (error) { setError(error instanceof Error ? error.message : 'Unable to open draft.') }
  }
  async function persist(draft: LocalDraft) {
    const record = await saveDraft(draft, metadata.current)
    metadata.current = { id: record.id, version: record.version, folders_etag: record.folders_etag }
  }

  if (active) return <JournalPreview key={active.key} initialDraft={active.draft}
    persistence={{ initiallySaved: active.saved, onSave: persist, onExit: () => { setActive(null); void load() } }} />

  return <section className="journalStudio" aria-label="Private journal editor">
    <h2 className="sectionTitle">journal editor</h2>
    {error && <p role="alert">{error}</p>}
    {loginRequired ? <a href="/api/auth/github/login">Sign in with GitHub</a>
      : !index ? error ? <button onClick={() => void load()}>Retry connection</button> : <p>Loading drafts…</p> : <>
        <p>Private drafts. Saving does not publish to the website.</p>
        <button onClick={() => {
          metadata.current = { id: null, version: 0, folders_etag: index.folders_etag }
          setActive({ key: crypto.randomUUID(), saved: false, draft: { title: 'Untitled entry', slug: `entry-${crypto.randomUUID()}`,
            folder_id: null, folders: index.folders, document: newCanvas() } })
        }}>New entry</button>
        <button onClick={() => void load()}>Refresh drafts</button>
        <button onClick={() => { void (async () => {
          try {
            const session = await editorRequest<{ csrf_token: string }>('auth/session')
            await editorRequest('auth/logout', { method: 'POST', headers: { 'X-CSRF-Token': session.csrf_token } })
            setIndex(null); setLoginRequired(true); setError('')
          } catch (error) { setError(error instanceof Error ? error.message : 'Unable to log out.') }
        })() }}>Log out</button>
        <ul>{index.entries.map(entry => <li key={entry.id}>
          <button onClick={() => void open(entry.id)}>{entry.title ?? entry.slug}</button>
        </li>)}</ul>
        {!index.entries.length && <p>No saved entries yet.</p>}
      </>}
  </section>
}
