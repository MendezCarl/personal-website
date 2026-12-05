import { useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { TextBlockEditor } from './TextBlockEditor'
import { RichTextPreview } from './RichTextPreview'
import { addElement, insertCanvasBlock, folderPath, newCanvas, removeElement, reorderElement, updatePlacement, validateCanvas, validateFolders,
  type CanvasDocument, type CanvasElement, type Folder, type LocalDraft, type Placement } from './canvas'
import './journal-editor.css'

function initialFolders(): Folder[] {
  const folders: Folder[] = []
  for (const file of Object.keys(import.meta.glob('../../content/**/*.md'))) {
    const parts = file.replace('../../content/', '').split('/').slice(0, -1)
    let parent_id: string | null = null
    for (const name of parts) {
      const id: string = parent_id ? `${parent_id}/${name}` : name
      if (!folders.some(f => f.id === id)) folders.push({ id, parent_id, name })
      parent_id = id
    }
  }
  return folders
}

export function JournalPreview() {
  const [document, setDocument] = useState(newCanvas)
  const [selected, setSelected] = useState<string | null>(() => document.reading_order[0] ?? null)
  const [inspector, setInspector] = useState<'page' | 'element' | 'layers' | 'folders' | 'snapshot'>('page')
  const [mode, setMode] = useState<'write' | 'read'>('write')
  const [folders, setFolders] = useState(initialFolders)
  const [folderId, setFolderId] = useState<string | null>(null)
  const [folderName, setFolderName] = useState('')
  const [title, setTitle] = useState('Untitled entry')
  const [slug] = useState(() => `entry-${crypto.randomUUID()}`)
  const [saved, setSaved] = useState<string | null>(null)
  const [epoch, setEpoch] = useState(0)
  const [notice, setNotice] = useState('Changes and snapshots live only in this tab.')
  const [error, setError] = useState('')
  const [textErrors, setTextErrors] = useState<Record<string, string>>({})
  const [focusTarget, setFocusTarget] = useState<string | null>(null)
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null)
  const paper = useRef<HTMLElement>(null)
  const drag = useRef<{ id: string; x: number; y: number; p: Placement; scale: number; angle: number } | null>(null)
  const element = document.elements.find(e => e.id === selected)
  const placement = selected ? document.desktop.placements[selected] : null

  function selectElement(id: string) {
    setSelected(id)
    setInspector('element')
    setFocusTarget(null)
  }
  function addBlock(type: CanvasElement['type']) {
    attempt(() => {
      const parent = element?.type === 'frame' ? element.id : placement?.parent_id ?? null
      const next = addElement(document, type, parent)
      change(next)
      const id = next.elements.at(-1)!.id
      selectElement(id)
      setFocusTarget(type === 'text' ? id : null)
    })
  }
  function change(next: CanvasDocument) {
    validateCanvas(next)
    setDocument(next)
    setNotice('Unsnapshotted changes in this tab.')
    setError('')
  }
  function attempt(action: () => void) {
    try { action(); setError('') } catch (e) { setError(e instanceof Error ? e.message : 'Unable to apply change.') }
  }
  function patchPlacement(patch: Partial<Placement>) {
    if (selected) attempt(() => change(updatePlacement(document, selected, patch)))
  }
  function patchElement(patch: Partial<CanvasElement>) {
    if (!element) return
    attempt(() => change({ ...document, elements: document.elements.map(e => e.id === selected ? { ...e, ...patch } as CanvasElement : e) }))
  }
  function startDrag(event: PointerEvent<HTMLButtonElement>, id: string) {
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    selectElement(id)
    let angle = 0
    let parent = document.desktop.placements[id].parent_id
    while (parent) {
      angle += document.desktop.placements[parent].rotation
      parent = document.desktop.placements[parent].parent_id
    }
    drag.current = { id, x: event.clientX, y: event.clientY, p: { ...document.desktop.placements[id] },
      scale: (paper.current?.clientWidth ?? 900) / document.desktop.canvas_width, angle: angle * Math.PI / 180 }
  }
  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const start = drag.current
    if (!start) return
    const dx = event.clientX - start.x, dy = event.clientY - start.y
    const x = Math.round(start.p.x + (dx * Math.cos(start.angle) + dy * Math.sin(start.angle)) / start.scale)
    const y = Math.max(0, Math.round(start.p.y - dx * Math.sin(start.angle) + dy * Math.cos(start.angle)))
    attempt(() => change(updatePlacement(document, start.id, { x, y })))
  }
  function reorder(id: string, direction: number) {
    change(reorderElement(document, id, direction))
  }
  function canReorder(id: string, direction: number) {
    const siblings = document.reading_order.filter(child => document.desktop.placements[child].parent_id === document.desktop.placements[id].parent_id)
    const target = siblings.indexOf(id) + direction
    return target >= 0 && target < siblings.length
  }
  function folderTree(parent: string | null) {
    return <ul className="journalFolderTree">{folders.filter(f => f.parent_id === parent).map(f => <li key={f.id}>
      <button aria-pressed={folderId === f.id} onClick={() => { setFolderId(f.id); setNotice('Unsnapshotted location change.') }}>{f.name}</button>
      {folderTree(f.id)}
    </li>)}</ul>
  }

  function renderChildren(parent: string | null, parentWidth: number) {
    return document.reading_order.filter(id => document.desktop.placements[id].parent_id === parent).map(id => {
      const e = document.elements.find(e => e.id === id)!
      const p = document.desktop.placements[id]
      const active = selected === id && mode === 'write'
      const style: CSSProperties = {
        width: `${p.width / parentWidth * 100}%`, minHeight: p.height,
        transform: `rotate(${p.rotation}deg)`, zIndex: p.layer,
        ...(p.flow ? { position: 'relative', marginLeft: `${p.x / parentWidth * 100}%`, marginTop: p.y }
          : { position: 'absolute', left: `${p.x / parentWidth * 100}%`, top: p.y, ...(e.type === 'shape' ? { height: p.height } : {}) }),
        ...(e.type === 'frame' ? { background: e.background.color === '#ffffff' ? 'var(--bg)' : e.background.color,
          overflow: e.clip ? 'hidden' : 'visible' } : {}),
        ...(e.type === 'shape' ? { background: e.color, borderRadius: e.shape === 'ellipse' ? '50%' : 0 } : {}),
      }
      return <section key={`${epoch}-${id}`} className={`journalElement journalElement-${e.type} ${active ? 'journalElementSelected' : ''}`}
        style={style} aria-label={`${e.type} ${document.reading_order.indexOf(id) + 1}`}
        onClick={event => { if (mode === 'write') { event.stopPropagation(); selectElement(id) } }}
        onFocus={event => { if (mode === 'write') { event.stopPropagation(); selectElement(id) } }}>
        {mode === 'write' && <div className="journalElementHandle">
          <button type="button" aria-label={`Move ${e.type} ${document.reading_order.indexOf(id) + 1}`}
            onPointerDown={event => startDrag(event, id)} onPointerMove={moveDrag}
            onPointerUp={() => { drag.current = null }} onPointerCancel={() => { drag.current = null }}
            onKeyDown={event => {
              const delta = event.shiftKey ? 10 : 1
              const offsets: Record<string, [number, number]> = { ArrowLeft: [-delta, 0], ArrowRight: [delta, 0], ArrowUp: [0, -delta], ArrowDown: [0, delta] }
              if (offsets[event.key]) {
                event.preventDefault(); event.stopPropagation(); selectElement(id)
                const [dx, dy] = offsets[event.key]
                attempt(() => change(updatePlacement(document, id, { x: p.x + dx, y: Math.max(0, p.y + dy) })))
              }
            }}>↕ {e.type}</button>
        </div>}
        {e.type === 'text' && (mode === 'write' ? <TextBlockEditor id={id} document={e.document} selected={active} toolbarHost={toolbarHost}
          focusOnMount={focusTarget === id}
          onInsert={(type, text) => {
            try {
              const next = insertCanvasBlock(document, type, id, text)
              change(next)
              const addedId = next.elements.at(-1)!.id
              selectElement(addedId)
              setFocusTarget(type === 'text' ? addedId : null)
              return true
            } catch (error) {
              setError(error instanceof Error ? error.message : 'Unable to insert block.')
              return false
            }
          }}
          onChange={text => { setDocument(previous => ({ ...previous, elements: previous.elements.map(item => item.id === id && item.type === 'text' ? { ...item, document: text } : item) })); setNotice('Unsnapshotted changes in this tab.') }}
          onError={message => setTextErrors(previous => ({ ...previous, [id]: message }))} />
          : <div className="journalText"><RichTextPreview document={e.document} /></div>)}
        {e.type === 'frame' && renderChildren(id, p.width)}
      </section>
    })
  }
  const folderOptions = folders.map(f => <option key={f.id} value={f.id}>{folderPath(folders, f.id).map(f => f.name).join(' / ')}</option>)

  return <section className="journalStudio" aria-label="Entry editor preview">
    <header className="journalStudioHeader"><h2 className="sectionTitle">entry editor <span className="journalPreviewLabel">/ desktop preview</span></h2><a href="/">back to website</a></header>
    <p className="journalLocalNotice">Local experiment. Nothing is saved to the database or published. Refreshing clears changes and snapshots.</p>
    <div className="journalEntryFields">
      <label>Title<input value={title} maxLength={200} onChange={e => { setTitle(e.target.value); setNotice('Unsnapshotted changes in this tab.') }} /></label>
      <label>Location<select value={folderId ?? ''} onChange={e => { setFolderId(e.target.value || null); setNotice('Unsnapshotted changes in this tab.') }}><option value="">Notes / root</option>{folderOptions}</select></label>
    </div>
    <p className="journalStatus">Notes / {folderPath(folders, folderId).map(f => f.name).join(' / ') || 'root'}</p>
    <div className="journalViewControls"><div role="group" aria-label="Editor view">
      <button aria-pressed={mode === 'write'} onClick={() => setMode('write')}>Write</button>
      <button aria-pressed={mode === 'read'} onClick={() => setMode('read')}>Read preview</button>
    </div></div>
    {mode === 'write' && <div className="journalFeatureToolbar" role="toolbar" aria-label="Journal tools">
      <button aria-pressed={inspector === 'page'} aria-controls="journal-inspector" onClick={() => setInspector('page')}>Page</button>
      <span className="journalToolSeparator" />
      {(['text', 'frame', 'shape'] as const).map(type => <button key={type} onClick={() => addBlock(type)}>Add {type}</button>)}
      <span className="journalToolSeparator" />
      <button disabled={!element} aria-pressed={inspector === 'element'} aria-controls="journal-inspector" onClick={() => setInspector('element')}>Selection</button>
      <button aria-pressed={inspector === 'layers'} aria-controls="journal-inspector" onClick={() => setInspector('layers')}>Layers</button>
      <button aria-pressed={inspector === 'folders'} aria-controls="journal-inspector" onClick={() => setInspector('folders')}>Folders</button>
      <button aria-pressed={inspector === 'snapshot'} aria-controls="journal-inspector" onClick={() => setInspector('snapshot')}>Snapshot</button>
    </div>}
    <div ref={setToolbarHost} className="journalToolbarHost" hidden={mode !== 'write'} />
    {mode === 'write' && <p className="journalSlashHint">Type / to add a block. Select a tool or element to see its details on the right.</p>}
    <p className="journalStatus" role="status">{notice}</p>
    {(error || Object.values(textErrors).some(Boolean)) && <p role="alert" className="journalError">{error || Object.values(textErrors).find(Boolean)}</p>}
    <div className={`journalStudioGrid ${mode === 'read' ? 'journalStudioGridRead' : ''}`}>
      <section className="journalWorkspace" aria-label="Journal workspace">
        <div className="journalPaperWrap"><article ref={paper} className={`journalPaper journalCanvas journalFont-${document.font} ${mode === 'read' ? 'journalCanvasRead' : ''}`}
          style={{ background: document.background.color === '#ffffff' ? 'var(--bg)' : document.background.color, minHeight: document.desktop.min_height,
            '--journal-accent': document.accent_color === '#4a4a4a' ? 'var(--text-primary)' : document.accent_color } as CSSProperties}>
          {renderChildren(null, document.desktop.canvas_width)}
        </article></div>
      </section>
      <aside id="journal-inspector" className="journalDesign" aria-label="Tool details" hidden={mode !== 'write'}>
        {inspector === 'page' && <>
        <h2 className="sectionTitle">page settings</h2>
        <label>Paper color<input type="color" value={document.background.color} onChange={e => attempt(() => change({ ...document, background: { color: e.target.value } }))} /></label>
        <label>Accent color<input type="color" value={document.accent_color} onChange={e => attempt(() => change({ ...document, accent_color: e.target.value }))} /></label>
        <label>Writing style<select value={document.font} onChange={e => attempt(() => change({ ...document, font: e.target.value as CanvasDocument['font'] }))}><option value="sans">Site default</option><option value="serif">Serif</option><option value="mono">Monospace</option></select></label>
        </>}
        {inspector === 'element' && (element && placement ? <>
          <h2 className="sectionTitle">{element.type} details</h2>
          <label>Parent frame<select value={placement.parent_id ?? ''} onChange={e => patchPlacement({ parent_id: e.target.value || null })}><option value="">Page</option>{document.elements.filter(e => e.type === 'frame' && e.id !== selected).map(e => <option key={e.id} value={e.id}>Frame {document.reading_order.indexOf(e.id) + 1}</option>)}</select></label>
          <div className="journalGeometry">{(['x', 'y', 'width', 'height', 'rotation', 'layer'] as const).map(key => <label key={key}>{key === 'y' && placement.flow ? 'Gap before' : key === 'height' && placement.flow ? 'Minimum height' : key}
            <input type="number" value={placement[key]} disabled={key === 'rotation' && element.type === 'text'}
              onChange={e => { if (e.target.value !== '') patchPlacement({ [key]: Number(e.target.value) }) }} /></label>)}
          </div>
          {element.type !== 'text' && <label><input type="checkbox" checked={placement.flow} onChange={e => patchPlacement({ flow: e.target.checked })} /> Follow content flow</label>}
          {element.type === 'frame' && <><label>Frame color<input type="color" value={element.background.color} onChange={e => patchElement({ background: { color: e.target.value } })} /></label><label><input type="checkbox" checked={element.clip} onChange={e => patchElement({ clip: e.target.checked })} /> Clip to frame</label></>}
          {element.type === 'shape' && <><label>Shape color<input type="color" value={element.color} onChange={e => patchElement({ color: e.target.value })} /></label><label>Shape<select value={element.shape} onChange={e => patchElement({ shape: e.target.value as 'rectangle' | 'ellipse' })}><option value="rectangle">Rectangle</option><option value="ellipse">Ellipse</option></select></label></>}
          <details className="journalInspectorMore"><summary>Layer actions</summary><button onClick={() => patchPlacement({ layer: Math.min(1000, placement.layer + 1) })}>Bring forward</button><button onClick={() => patchPlacement({ layer: Math.max(-1000, placement.layer - 1) })}>Send backward</button></details>
          <button onClick={() => { const next = removeElement(document, element.id); change(next); setSelected(null); setInspector('page'); setTextErrors(previous => Object.fromEntries(Object.entries(previous).filter(([id]) => next.elements.some(e => e.id === id)))) }}>Delete {element.type}{element.type === 'frame' ? ' and contents' : ''}</button>
        </> : <><h2 className="sectionTitle">element details</h2><p>Select a block or add an element from the toolbar.</p></>)}
        {inspector === 'layers' && <>
        <h2 className="sectionTitle">layers & reading order</h2><p>Arrow buttons change reading order. Visual layers are independent.</p>
        <ol className="journalLayers">{document.reading_order.map((id, i) => <li key={id}><button aria-pressed={selected === id} onClick={() => setSelected(id)}>{document.elements.find(e => e.id === id)!.type} {i + 1}</button><button aria-label={`Earlier ${i + 1}`} disabled={!canReorder(id, -1)} onClick={() => reorder(id, -1)}>↑</button><button aria-label={`Later ${i + 1}`} disabled={!canReorder(id, 1)} onClick={() => reorder(id, 1)}>↓</button></li>)}</ol>
        </>}
        {inspector === 'folders' && <>
        <h2 className="sectionTitle">folders</h2>
        <nav aria-label="Folder tree"><button aria-pressed={folderId === null} onClick={() => setFolderId(null)}>Notes / root</button>{folderTree(null)}</nav>
        <p>New folders are created inside the selected Location.</p>
        <form onSubmit={e => { e.preventDefault(); attempt(() => {
          const next = [...folders, { id: crypto.randomUUID(), name: folderName.trim(), parent_id: folderId }]
          validateFolders(next); setFolders(next); setFolderName(''); setNotice('Folder changes have not been snapshotted.')
        }) }}><label>New folder name<input value={folderName} maxLength={100} onChange={e => setFolderName(e.target.value)} /></label><button type="submit">Create folder</button></form>
        {folderId && <label>Move selected folder to<select value={folders.find(f => f.id === folderId)?.parent_id ?? ''} onChange={e => attempt(() => {
          const next = folders.map(f => f.id === folderId ? { ...f, parent_id: e.target.value || null } : f)
          validateFolders(next); setFolders(next); setNotice('Folder changes have not been snapshotted.')
        })}><option value="">Notes / root</option>{folderOptions}</select></label>}
        </>}
        {inspector === 'snapshot' && <>
        <h2 className="sectionTitle">snapshot</h2><p>Keep an in-memory copy to reopen in this tab. Refreshing clears it.</p>
        <button disabled={Object.values(textErrors).some(Boolean)} onClick={() => attempt(() => {
          if (!title.trim()) throw new Error('Give the entry a title.')
          validateCanvas(document); validateFolders(folders)
          const draft: LocalDraft = { title, slug, folder_id: folderId, folders, document }
          setSaved(JSON.stringify(draft)); setNotice('Snapshot stored in memory for this tab.')
        })}>Store snapshot</button>
        <button disabled={!saved} onClick={() => attempt(() => {
          const draft = JSON.parse(saved!) as LocalDraft
          validateCanvas(draft.document); validateFolders(draft.folders)
          setDocument(draft.document); setTitle(draft.title); setFolders(draft.folders); setFolderId(draft.folder_id)
          setSelected(null); setFocusTarget(null); setEpoch(e => e + 1); setTextErrors({}); setNotice('Snapshot reopened with text, location, and design.')
        })}>Reopen snapshot</button>
        </>}
      </aside>
    </div>
  </section>
}
