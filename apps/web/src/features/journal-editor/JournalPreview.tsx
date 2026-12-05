import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from 'react'
import { alignElements, setFlowGap, snapDrag, type AlignAction, type Box, type Guide } from './alignment'
import { TextBlockEditor } from './TextBlockEditor'
import { LocationPicker } from './LocationPicker'
import { EditorAPIError } from './editorApi'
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

type Persistence = { initiallySaved: boolean; onSave: (draft: LocalDraft) => Promise<void>; onExit: () => void }

export function JournalPreview({ initialDraft, persistence }: { initialDraft?: LocalDraft; persistence?: Persistence } = {}) {
  const [document, setDocument] = useState(() => initialDraft?.document ?? newCanvas())
  const [selected, setSelected] = useState<string | null>(() => document.reading_order[0] ?? null)
  const [inspector, setInspector] = useState<'page' | 'element' | 'layers' | 'folders' | 'snapshot' | 'align'>('page')
  const [mode, setMode] = useState<'write' | 'read'>('write')
  const [folders, setFolders] = useState(() => initialDraft?.folders ?? initialFolders())
  const [folderId, setFolderId] = useState<string | null>(initialDraft?.folder_id ?? null)
  const [locationOpen, setLocationOpen] = useState(false)
  const [title, setTitle] = useState(initialDraft?.title ?? 'Untitled entry')
  const [slug] = useState(() => initialDraft?.slug ?? `entry-${crypto.randomUUID()}`)
  const [saved, setSaved] = useState<string | null>(null)
  const draft: LocalDraft = { title, slug, folder_id: folderId, folders, document }
  const fingerprint = JSON.stringify(draft)
  const [savedFingerprint, setSavedFingerprint] = useState(() => persistence?.initiallySaved ? fingerprint : null)
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [saveErrorStatus, setSaveErrorStatus] = useState<number | null>(null)
  const dirty = Boolean(persistence) && fingerprint !== savedFingerprint
  useEffect(() => {
    if (!dirty && !saving) return
    function beforeUnload(event: BeforeUnloadEvent) { event.preventDefault(); event.returnValue = '' }
    function beforeNavigate(event: Event) {
      if (saving) { event.preventDefault(); return }
      if (!window.confirm('Discard unsaved changes?')) event.preventDefault()
    }
    window.addEventListener('beforeunload', beforeUnload)
    window.addEventListener('journal-before-navigate', beforeNavigate)
    return () => {
      window.removeEventListener('beforeunload', beforeUnload)
      window.removeEventListener('journal-before-navigate', beforeNavigate)
    }
  }, [dirty, saving])
  async function persistDraft() {
    if (!persistence || saving) return
    try {
      validateCanvas(document); validateFolders(folders)
      if (!title.trim()) throw new Error('Give the entry a title.')
      setSaving(true); setSaveError(''); setSaveErrorStatus(null)
      await persistence.onSave(draft)
      setSavedFingerprint(fingerprint)
    } catch (error) {
      setSaveError(error instanceof Error ? error.message : 'Save failed. Your edits are still in this tab.')
      setSaveErrorStatus(error instanceof EditorAPIError ? error.status : null)
    } finally { setSaving(false) }
  }
  const [epoch, setEpoch] = useState(0)
  const [notice, setNotice] = useState('Changes and snapshots live only in this tab.')
  const [error, setError] = useState('')
  const [textErrors, setTextErrors] = useState<Record<string, string>>({})
  const [focusTarget, setFocusTarget] = useState<string | null>(null)
  const [toolbarHost, setToolbarHost] = useState<HTMLDivElement | null>(null)
  const [showGrid, setShowGrid] = useState(false)
  const [snapEnabled, setSnapEnabled] = useState(true)
  const [gridSize, setGridSize] = useState(16)
  const [alignmentIds, setAlignmentIds] = useState<string[]>([])
  const [alignReference, setAlignReference] = useState<'selection' | 'parent'>('selection')
  const [flowGap, setFlowGapValue] = useState(24)
  const [guides, setGuides] = useState<{ parent: string | null; lines: Guide[] } | null>(null)
  const paper = useRef<HTMLElement>(null)
  const drag = useRef<{ id: string; x: number; y: number; p: Placement; scale: number; angle: number; box: Box; peers: Box[] } | null>(null)
  const element = document.elements.find(e => e.id === selected)
  const placement = selected ? document.desktop.placements[selected] : null

  const aligned = alignmentIds.filter(id => document.desktop.placements[id])
  const allAbsolute = aligned.length > 0 && aligned.every(id => !document.desktop.placements[id].flow)
  const allFlow = aligned.length > 0 && aligned.every(id => document.desktop.placements[id].flow)
  const canAlign = aligned.length > 0 && (alignReference === 'parent' || aligned.length >= 2)

  function measuredBoxes(): Record<string, Box> {
    return Object.fromEntries(Array.from(paper.current?.querySelectorAll<HTMLElement>('[data-journal-id]') ?? []).map(node => {
      const id = node.dataset.journalId!, p = document.desktop.placements[id]
      return [id, { x: p.x, y: p.flow ? node.offsetTop : p.y, width: p.width,
        height: Number.parseFloat(window.getComputedStyle(node).height) || node.offsetHeight }]
    }))
  }

  function parentBox(id: string): Box {
    const parent = document.desktop.placements[id].parent_id
    const nodes = Array.from(paper.current?.querySelectorAll<HTMLElement>('[data-journal-id]') ?? [])
    const node = parent ? nodes.find(node => node.dataset.journalId === parent) : paper.current
    return { x: 0, y: 0, width: parent ? document.desktop.placements[parent].width : document.desktop.canvas_width,
      height: node?.offsetHeight ?? document.desktop.min_height }
  }
  function applyAlignment(action: AlignAction) {
    attempt(() => {
      const reference = alignReference === 'parent' && !action.endsWith('-gaps') ? parentBox(aligned[0]) : undefined
      change(alignElements(document, aligned, measuredBoxes(), action, reference))
    })
  }
  function toggleAlignment(id: string) {
    setAlignmentIds(previous => {
      const existing = previous.filter(id => document.desktop.placements[id])
      if (existing.includes(id)) return existing.filter(item => item !== id)
      if (existing.length && document.desktop.placements[existing[0]].parent_id !== document.desktop.placements[id].parent_id) return [id]
      return [...existing, id]
    })
  }
  function renderGuides(parent: string | null, width: number) {
    if (mode !== 'write' || guides?.parent !== parent) return null
    return guides.lines.map((guide, i) => <div key={`guide-${i}`} aria-hidden="true" className={`journalAlignmentGuide journalAlignmentGuide-${guide.axis}`}
      style={guide.axis === 'x' ? { left: `${guide.position / width * 100}%` } : { top: guide.position }} />)
  }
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
    const boxes = measuredBoxes()
    const containerId = document.desktop.placements[id].parent_id
    const peers = Object.entries(boxes).filter(([other]) => other !== id && document.desktop.placements[other].parent_id === containerId).map(([, box]) => box)
    drag.current = { id, x: event.clientX, y: event.clientY, p: { ...document.desktop.placements[id] },
      scale: (paper.current?.clientWidth ?? 900) / document.desktop.canvas_width, angle: angle * Math.PI / 180, box: boxes[id], peers: [...peers, parentBox(id)] }
  }
  function moveDrag(event: PointerEvent<HTMLButtonElement>) {
    const start = drag.current
    if (!start) return
    const dx = event.clientX - start.x, dy = event.clientY - start.y
    const x = Math.round(start.p.x + (dx * Math.cos(start.angle) + dy * Math.sin(start.angle)) / start.scale)
    const y = Math.max(0, Math.round(start.p.y - dx * Math.sin(start.angle) + dy * Math.cos(start.angle)))
    const snapped = snapEnabled && !event.altKey
      ? snapDrag({ x, y }, start.p, start.box, start.peers, gridSize, { x: 6 / start.scale, y: 6 })
      : { x, y, guides: [] }
    attempt(() => {
      change(updatePlacement(document, start.id, { x: snapped.x, y: snapped.y }))
      setGuides({ parent: start.p.parent_id, lines: snapped.guides })
    })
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
      return <section key={`${epoch}-${id}`} className={`journalElement journalElement-${e.type} ${active ? 'journalElementSelected' : ''} ${inspector === 'align' && aligned.includes(id) ? 'journalElementAlignSelected' : ''}`}
        data-journal-id={id}
        style={style} aria-label={`${e.type} ${document.reading_order.indexOf(id) + 1}`}
        onClick={event => { if (mode === 'write') { event.stopPropagation(); selectElement(id) } }}
        onFocus={event => { if (mode === 'write') { event.stopPropagation(); selectElement(id) } }}>
        {mode === 'write' && <div className="journalElementHandle">
          <button type="button" aria-label={`Move ${e.type} ${document.reading_order.indexOf(id) + 1}`}
            onPointerDown={event => startDrag(event, id)} onPointerMove={moveDrag}
            onPointerUp={() => { drag.current = null; setGuides(null) }} onPointerCancel={() => { drag.current = null; setGuides(null) }}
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
        {e.type === 'frame' && <>{renderChildren(id, p.width)}{renderGuides(id, p.width)}</>}
      </section>
    })
  }
  const folderOptions = folders.map(f => <option key={f.id} value={f.id}>{folderPath(folders, f.id).map(f => f.name).join(' / ')}</option>)

  return <section className="journalStudio" aria-label="Entry editor preview">
    <header className="journalStudioHeader"><h2 className="sectionTitle">entry editor <span className="journalPreviewLabel">/ {persistence ? 'private drafts' : 'desktop preview'}</span></h2><a href="/">back to website</a></header>
    {persistence ? <div className="journalPersistence">
      <p>Manual draft saves go to the database. Saving does not publish.</p>
      <button disabled={saving || !dirty || Object.values(textErrors).some(Boolean)} onClick={() => void persistDraft()}>Save draft</button>
      <button disabled={saving} onClick={() => { if (!dirty || window.confirm('Discard unsaved changes?')) persistence.onExit() }}>Back to drafts</button>
      <span role="status">{saving ? 'Saving…' : saveError ? 'Save failed — edits kept in this tab.' : dirty ? 'Unsaved changes' : 'Saved to database'}</span>
      {saveError && <p role="alert">{saveError}
        {saveErrorStatus === 401 && <> <a href="/api/auth/github/login" target="_blank" rel="noopener noreferrer">Sign in again in a new tab</a>, then retry saving here.</>}
        {saveErrorStatus === 409 && <> Keep this tab open and <a href="/frontend" target="_blank" rel="noopener noreferrer">review the saved draft in another tab</a> before reconciling your edits.</>}
      </p>}
    </div> : <p className="journalLocalNotice">Local experiment. Nothing is saved to the database or published. Refreshing clears changes and snapshots.</p>}
    <div className="journalEntryFields">
      <label>Title<input value={title} maxLength={200} onChange={e => { setTitle(e.target.value); setNotice('Unsnapshotted changes in this tab.') }} /></label>
      <div className="journalLocationSummary">
        <button type="button" className="journalLocationTrigger" aria-haspopup="dialog" aria-expanded={locationOpen}
          aria-controls={locationOpen ? 'journal-location-picker' : undefined}
          onClick={() => setLocationOpen(true)}>Location</button>
      </div>
    </div>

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
      <button aria-pressed={inspector === 'align'} aria-controls="journal-inspector" onClick={() => { setInspector('align'); if (!aligned.length && selected) setAlignmentIds([selected]) }}>Align</button>
      <button aria-pressed={showGrid} onClick={() => setShowGrid(value => !value)}>Grid</button>
      <button aria-pressed={snapEnabled} onClick={() => { setSnapEnabled(value => !value); setGuides(null) }}>Snap</button>
      <button aria-pressed={inspector === 'layers'} aria-controls="journal-inspector" onClick={() => setInspector('layers')}>Layers</button>
      <button aria-pressed={inspector === 'folders'} aria-controls="journal-inspector" onClick={() => setInspector('folders')}>Folders</button>
      <button aria-pressed={inspector === 'snapshot'} aria-controls="journal-inspector" onClick={() => setInspector('snapshot')}>Snapshot</button>
    </div>}
    <div ref={setToolbarHost} className="journalToolbarHost" hidden={mode !== 'write'} />
    {mode === 'write' && <p className="journalSlashHint">Type / to add a block. Select a tool or element to see its details on the right.</p>}
    <p className="journalStatus" role="status">{persistence ? 'Snapshots are temporary in-tab copies; use Save draft for database storage.' : notice}</p>
    {(error || Object.values(textErrors).some(Boolean)) && <p role="alert" className="journalError">{error || Object.values(textErrors).find(Boolean)}</p>}
    <div className={`journalStudioGrid ${mode === 'read' ? 'journalStudioGridRead' : ''}`}>
      <section className="journalWorkspace" aria-label="Journal workspace">
        <div className="journalPaperWrap"><article ref={paper} className={`journalPaper journalCanvas journalFont-${document.font} ${mode === 'read' ? 'journalCanvasRead' : ''} ${showGrid && mode === 'write' ? 'journalCanvasGrid' : ''}`}
          style={{ background: document.background.color === '#ffffff' ? 'var(--bg)' : document.background.color, minHeight: document.desktop.min_height,
            '--journal-accent': document.accent_color === '#4a4a4a' ? 'var(--text-primary)' : document.accent_color } as CSSProperties}>
          {renderChildren(null, document.desktop.canvas_width)}
          {showGrid && mode === 'write' && <svg className="journalGridOverlay" aria-hidden="true" focusable="false">
            <defs><pattern id="journal-canvas-grid" patternUnits="userSpaceOnUse" width={`${gridSize / document.desktop.canvas_width * 100}%`} height={gridSize}>
              <path d={`M 0 ${gridSize} V 0 H 1000`} fill="none" stroke="rgba(120, 120, 120, .3)" strokeWidth="1" />
            </pattern></defs>
            <rect width="100%" height="100%" fill="url(#journal-canvas-grid)" />
          </svg>}
          {renderGuides(null, document.desktop.canvas_width)}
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
        {inspector === 'align' && <>
          <h2 className="sectionTitle">grid & alignment</h2>
          <label>Grid spacing<select value={gridSize} onChange={event => setGridSize(Number(event.target.value))}>
            {[8, 16, 24, 32].map(size => <option key={size} value={size}>{size} units</option>)}
          </select></label>
          <p>Snap uses the grid and nearby component edges or centers. Hold Alt while dragging to move freely.</p>
          <h3>components</h3>
          <p>Choose components in the same page or frame. Choosing a different frame starts a new group.</p>
          <div className="journalAlignmentSelection">{document.reading_order.map((id, i) => <label key={id}>
            <input type="checkbox" checked={aligned.includes(id)} onChange={() => toggleAlignment(id)} />
            {document.elements.find(e => e.id === id)!.type} {i + 1}
          </label>)}</div>
          <button onClick={() => setAlignmentIds([])}>Clear selection</button>
          <label>Align to<select value={alignReference} onChange={event => setAlignReference(event.target.value as 'selection' | 'parent')}>
            <option value="selection">Selected components</option><option value="parent">Containing page / frame</option>
          </select></label>
          <div className="journalAlignButtons" role="group" aria-label="Alignment actions">
            {(['left', 'center', 'right', 'top', 'middle', 'bottom'] as const).map(action => <button key={action}
              disabled={!canAlign || (['top', 'middle', 'bottom'].includes(action) && !allAbsolute)} onClick={() => applyAlignment(action)}>{action}</button>)}
          </div>
          <div className="journalAlignButtons">
            <button disabled={aligned.length < 3} onClick={() => applyAlignment('horizontal-gaps')}>Equal horizontal gaps</button>
            <button disabled={aligned.length < 3 || !allAbsolute} onClick={() => applyAlignment('vertical-gaps')}>Equal vertical gaps</button>
          </div>
          <label>Flow gap<input type="number" min="0" max="100000" value={flowGap} onChange={event => setFlowGapValue(Number(event.target.value))} /></label>
          <button disabled={!allFlow} onClick={() => attempt(() => change(setFlowGap(document, aligned, flowGap)))}>Apply flow gap</button>
          <p>Text and flowing frames keep their reading flow. Use flow gaps for their vertical spacing. Alignment uses layout boxes before rotation.</p>
        </>}
        {inspector === 'layers' && <>
        <h2 className="sectionTitle">layers & reading order</h2><p>Arrow buttons change reading order. Visual layers are independent.</p>
        <ol className="journalLayers">{document.reading_order.map((id, i) => <li key={id}><button aria-pressed={selected === id} onClick={() => setSelected(id)}>{document.elements.find(e => e.id === id)!.type} {i + 1}</button><button aria-label={`Earlier ${i + 1}`} disabled={!canReorder(id, -1)} onClick={() => reorder(id, -1)}>↑</button><button aria-label={`Later ${i + 1}`} disabled={!canReorder(id, 1)} onClick={() => reorder(id, 1)}>↓</button></li>)}</ol>
        </>}
        {inspector === 'folders' && <>
        <h2 className="sectionTitle">folders</h2>
        <nav aria-label="Folder tree"><button aria-pressed={folderId === null} onClick={() => setFolderId(null)}>Notes / root</button>{folderTree(null)}</nav>
        <button type="button" onClick={() => setLocationOpen(true)}>Choose or create location</button>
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
    {locationOpen && <LocationPicker folders={folders} location={folderId} onCancel={() => setLocationOpen(false)}
      onChoose={(nextFolders, location) => {
        setFolders(nextFolders)
        setFolderId(location)
        setLocationOpen(false)
        setNotice('Location updated in this tab. Store a snapshot to keep it with the page.')
      }} />}
  </section>
}
