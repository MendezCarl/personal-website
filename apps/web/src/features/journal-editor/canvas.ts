import { initialText, type Design } from './snapshot.ts'
import { fromStoredRichText, type RichNode } from './richText.ts'

export type CanvasElement =
  | { id: string; type: 'text'; document: RichNode }
  | { id: string; type: 'frame'; background: { color: string }; clip: boolean }
  | { id: string; type: 'shape'; shape: 'rectangle' | 'ellipse'; color: string }
export type Placement = {
  x: number; y: number; width: number; height: number; rotation: number; layer: number
  parent_id: string | null; flow: boolean
}
export type CanvasDocument = {
  schema_version: 2; background: { color: string }; accent_color: string; font: Design['font']
  elements: CanvasElement[]
  desktop: { canvas_width: number; min_height: number; placements: Record<string, Placement> }
  reading_order: string[]
}
export type Folder = { id: string; parent_id: string | null; name: string }
export type LocalDraft = { title: string; slug: string; folder_id: string | null; folders: Folder[]; document: CanvasDocument }

export function newCanvas(): CanvasDocument {
  const id = crypto.randomUUID()
  return {
    schema_version: 2, background: { color: '#ffffff' }, accent_color: '#4a4a4a', font: 'sans',
    elements: [{ id, type: 'text', document: structuredClone(initialText) }],
    desktop: { canvas_width: 900, min_height: 650, placements: {
      [id]: { x: 24, y: 24, width: 820, height: 100, rotation: 0, layer: 0, parent_id: null, flow: true },
    } }, reading_order: [id],
  }
}

export function addElement(document: CanvasDocument, type: CanvasElement['type'], parent_id: string | null): CanvasDocument {
  if (document.elements.length >= 200) throw new Error('A page can have at most 200 elements.')
  const id = crypto.randomUUID()
  const element: CanvasElement = type === 'text' ? { id, type, document: structuredClone(initialText) }
    : type === 'frame' ? { id, type, background: { color: '#ffffff' }, clip: false }
      : { id, type, shape: 'rectangle', color: '#c9b5e6' }
  const parentWidth = parent_id ? document.desktop.placements[parent_id].width : document.desktop.canvas_width
  const next = structuredClone(document)
  next.elements.push(element)
  next.reading_order.push(id)
  next.desktop.placements[id] = { x: 24, y: 24, width: Math.max(40, parentWidth - 72), height: type === 'frame' ? 240 : 100,
    rotation: 0, layer: 0, parent_id, flow: type !== 'shape' }
  next.reading_order = treeOrder(next)
  validateCanvas(next)
  return next
}

export function updatePlacement(document: CanvasDocument, id: string, patch: Partial<Placement>): CanvasDocument {
  const next = structuredClone(document)
  next.desktop.placements[id] = { ...next.desktop.placements[id], ...patch }
  next.reading_order = treeOrder(next)
  validateCanvas(next)
  return next
}

export function removeElement(document: CanvasDocument, id: string): CanvasDocument {
  const removed = new Set([id])
  for (let i = 0; i < 5; i++) for (const [child, p] of Object.entries(document.desktop.placements)) {
    if (p.parent_id && removed.has(p.parent_id)) removed.add(child)
  }
  return { ...document, elements: document.elements.filter(e => !removed.has(e.id)),
    reading_order: document.reading_order.filter(id => !removed.has(id)),
    desktop: { ...document.desktop, placements: Object.fromEntries(Object.entries(document.desktop.placements).filter(([id]) => !removed.has(id))) } }
}

// A depth-first reading order matches the accessible DOM, independent of layers.
export function treeOrder(document: CanvasDocument): string[] {
  const result: string[] = []
  function visit(parent: string | null, depth: number) {
    if (depth > 5) throw new Error('Invalid frame nesting or cycle.')
    for (const id of document.reading_order) {
      if (document.desktop.placements[id]?.parent_id === parent) {
        result.push(id)
        visit(id, depth + 1)
      }
    }
  }
  visit(null, 0)
  if (result.length !== document.elements.length) throw new Error('Invalid frame nesting or cycle.')
  return result
}

export function reorderElement(document: CanvasDocument, id: string, direction: number): CanvasDocument {
  const parent = document.desktop.placements[id].parent_id
  const siblings = document.reading_order.filter(child => document.desktop.placements[child].parent_id === parent)
  const index = siblings.indexOf(id), target = index + direction
  if (target < 0 || target >= siblings.length) return document
  const order = [...document.reading_order]
  const a = order.indexOf(id), b = order.indexOf(siblings[target])
  ;[order[a], order[b]] = [order[b], order[a]]
  const next = { ...document, reading_order: order }
  next.reading_order = treeOrder(next)
  return next
}

export function validateCanvas(document: CanvasDocument) {
  if ('asset_id' in document.background && document.background.asset_id != null) throw new Error('Background images are not supported by this editor yet.')
  const ids = new Set(document.elements.map(e => e.id))
  if (document.schema_version !== 2 || ids.size !== document.elements.length || ids.size > 200
    || document.reading_order.length !== ids.size || new Set(document.reading_order).size !== ids.size
    || document.reading_order.some(id => !ids.has(id))
    || Object.keys(document.desktop.placements).length !== ids.size) throw new Error('Invalid canvas references.')
  const color = /^#[0-9a-f]{6}$/i
  if (!color.test(document.background.color) || !color.test(document.accent_color)) throw new Error('Invalid page color.')
  for (const element of document.elements) {
    if (!['text', 'frame', 'shape'].includes(element.type)) throw new Error('This entry contains elements not supported by this editor yet.')
    if (element.type === 'frame' && 'asset_id' in element.background && element.background.asset_id != null) throw new Error('Frame images are not supported by this editor yet.')
    if (element.type === 'text') fromStoredRichText(element.document)
    if (element.type === 'frame' && !color.test(element.background.color)) throw new Error('Invalid frame color.')
    if (element.type === 'shape' && !color.test(element.color)) throw new Error('Invalid shape color.')
    const p = document.desktop.placements[element.id]
    if (!p || ![p.x, p.y, p.width, p.height, p.rotation, p.layer].every(Number.isFinite)
      || p.x < -100000 || p.x > 100000 || p.y < 0 || p.y > 100000
      || p.width < 1 || p.width > 100000 || p.height < 1 || p.height > 100000
      || Math.abs(p.rotation) > 180 || !Number.isInteger(p.layer) || Math.abs(p.layer) > 1000) throw new Error('Invalid dimensions or position.')
    if (element.type === 'text' && (!p.flow || p.rotation !== 0)) throw new Error('Text must flow without rotation.')
    let parent = p.parent_id
    const seen = new Set([element.id])
    let depth = 0
    while (parent !== null) {
      if (seen.has(parent) || document.elements.find(e => e.id === parent)?.type !== 'frame') throw new Error('Choose a frame outside this element’s descendants.')
      if (++depth > 4) throw new Error('Frames support at most four nesting levels.')
      seen.add(parent)
      parent = document.desktop.placements[parent].parent_id
    }
  }
  if (treeOrder(document).join(',') !== document.reading_order.join(',')) throw new Error('Reading order must keep frame contents together.')
  if (new TextEncoder().encode(JSON.stringify(document)).length > 1000000) throw new Error('Page exceeds the size limit.')
}

export function folderPath(folders: Folder[], id: string | null): Folder[] {
  const path: Folder[] = []
  const seen = new Set<string>()
  while (id !== null) {
    const folder = folders.find(f => f.id === id)
    if (!folder || seen.has(id) || path.length >= 16) throw new Error('Invalid folder ancestry or depth.')
    path.unshift(folder)
    seen.add(id)
    id = folder.parent_id
  }
  return path
}

export function validateFolders(folders: Folder[]) {
  if (new Set(folders.map(f => f.id)).size !== folders.length) throw new Error('Duplicate folder IDs.')
  const siblings = new Set<string>()
  for (const folder of folders) {
    folderPath(folders, folder.id)
    const key = `${folder.parent_id}/${folder.name.trim().toLowerCase()}`
    if (!folder.name.trim() || folder.name.trim().length > 100 || siblings.has(key)) throw new Error('Use a unique folder name within its parent (1–100 characters).')
    siblings.add(key)
  }
}

export function insertCanvasBlock(document: CanvasDocument, type: CanvasElement['type'], sourceId: string, sourceText: RichNode): CanvasDocument {
  const source = document.elements.find(e => e.id === sourceId)
  if (source?.type !== 'text') throw new Error('Insert commands require a text block.')
  const parent = document.desktop.placements[sourceId].parent_id
  const replaceEmpty = sourceText.content?.length === 1
    && sourceText.content[0].type === 'paragraph' && !sourceText.content[0].content?.length
  let prepared: CanvasDocument = { ...document, elements: document.elements.map(e => e.id === sourceId && e.type === 'text' ? { ...e, document: sourceText } : e) }
  if (replaceEmpty) prepared = removeElement(prepared, sourceId)
  const next = addElement(prepared, type, parent)
  const id = next.elements.at(-1)!.id
  // Slash insertion creates a section in flow; decorations can opt out afterward.
  next.desktop.placements[id].flow = true
  next.reading_order = next.reading_order.filter(item => item !== id)
  const index = replaceEmpty ? document.reading_order.indexOf(sourceId) : next.reading_order.indexOf(sourceId) + 1
  next.reading_order.splice(index, 0, id)
  next.reading_order = treeOrder(next)
  validateCanvas(next)
  return next
}
