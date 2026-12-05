import { useEffect, useRef, useState } from 'react'
import { folderPath, validateFolders, type Folder } from './canvas'

export function LocationPicker({ folders, location, onChoose, onCancel }: {
  folders: Folder[]; location: string | null
  onChoose: (folders: Folder[], location: string | null) => void
  onCancel: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const [draftFolders, setDraftFolders] = useState(() => structuredClone(folders))
  const [selected, setSelected] = useState(location)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [error, setError] = useState('')
  const path = ['Notes', ...folderPath(draftFolders, selected).map(folder => folder.name)].join(' / ')

  useEffect(() => {
    const modal = dialog.current!
    modal.showModal()
    return () => modal.close()
  }, [])
  useEffect(() => { if (creating) nameInput.current?.focus() }, [creating])
  useEffect(() => {
    if (creating) return
    Array.from(dialog.current?.querySelectorAll<HTMLButtonElement>('[data-location-id]') ?? [])
      .find(button => button.dataset.locationId === (selected ?? ''))?.focus()
  }, [selected, draftFolders, creating])

  function dismiss() {
    dialog.current?.close()
    onCancel()
  }

  function select(id: string | null) {
    setSelected(id)
    setError('')
  }
  function renderFolders(parent: string | null) {
    return draftFolders.some(folder => folder.parent_id === parent) && <ul>
      {draftFolders.filter(folder => folder.parent_id === parent).map(folder => <li key={folder.id}>
        <button type="button" data-location-id={folder.id} aria-pressed={selected === folder.id} onClick={() => select(folder.id)}>{folder.name}</button>
        {renderFolders(folder.id)}
      </li>)}
    </ul>
  }
  function createLocation() {
    try {
      const id = crypto.randomUUID()
      const next = [...draftFolders, { id, parent_id: selected, name: name.trim() }]
      validateFolders(next)
      setDraftFolders(next)
      setSelected(id)
      setName('')
      setCreating(false)
      setError('')
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Unable to create location.')
    }
  }

  return <dialog ref={dialog} id="journal-location-picker" className="journalLocationDialog"
    aria-modal="true" aria-labelledby="journal-location-title" aria-describedby="journal-location-description"
    onCancel={event => { event.preventDefault(); dismiss() }}
    onClick={event => {
      if (event.target !== event.currentTarget) return
      const rect = event.currentTarget.getBoundingClientRect()
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) dismiss()
    }}>
    <header className="journalLocationHeader">
      <h2 id="journal-location-title">Page location</h2>
      <button type="button" aria-label="Close location picker" onClick={dismiss}>×</button>
    </header>
    <p id="journal-location-description">Choose where this page belongs, or create a new location.</p>
    <nav className="journalLocationTree" aria-label="Choose a location">
      <button type="button" data-location-id="" aria-pressed={selected === null} onClick={() => select(null)}>Notes</button>
      {renderFolders(null)}
    </nav>
    <p className="journalLocationDestination"><span>Selected location</span><strong>{path}</strong></p>
    {!creating ? <button type="button" className="journalLocationNew" onClick={() => setCreating(true)}>New location</button>
      : <form className="journalLocationCreate" onSubmit={event => { event.preventDefault(); createLocation() }}>
        <label htmlFor="journal-new-location">New location name</label>
        <input ref={nameInput} id="journal-new-location" value={name} maxLength={100} onChange={event => { setName(event.target.value); setError('') }} />
        <small>Inside {path}</small>
        <div><button type="submit">Create location</button><button type="button" onClick={() => { setCreating(false); setName(''); setError('') }}>Cancel new location</button></div>
      </form>}
    {error && <p role="alert" className="journalError">{error}</p>}
    <footer className="journalLocationFooter">
      <button type="button" onClick={dismiss}>Cancel</button>
      <button type="button" className="journalPrimary" onClick={() => {
        if (creating && name.trim()) { setError('Create the new location first, or cancel it before choosing a destination.'); return }
        dialog.current?.close()
        onChoose(draftFolders, selected)
      }}>Use this location</button>
    </footer>
  </dialog>
}
