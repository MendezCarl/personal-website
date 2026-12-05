import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { addElement, newCanvas, updatePlacement, removeElement, validateCanvas, validateFolders, folderPath, type CanvasDocument } from '../src/features/journal-editor/canvas.ts'

test('a nested frame snapshot preserves text, clipping, and relative placements', () => {
  let page = addElement(newCanvas(), 'frame', null)
  const frame = page.elements.at(-1)!.id
  page = addElement(page, 'text', frame)
  const text = page.elements.at(-1)!.id
  page = updatePlacement(page, frame, { rotation: 25, width: 400 })
  assert.equal(page.desktop.placements[text].parent_id, frame)
  const child = structuredClone(page.desktop.placements[text])
  page = updatePlacement(page, frame, { width: 300, x: 100 })
  assert.deepEqual(page.desktop.placements[text], child)
  const reopened = JSON.parse(JSON.stringify(page))
  validateCanvas(reopened)
  assert.deepEqual(reopened, page)
  assert.equal(removeElement(page, frame).elements.length, 1)
})

test('parent cycles, non-frame parents, invalid geometry, and rotated text are rejected', () => {
  let page = addElement(newCanvas(), 'frame', null)
  const frame = page.elements.at(-1)!.id
  const text = page.elements[0].id
  assert.throws(() => updatePlacement(page, frame, { parent_id: frame }), /descendants|cycle/)
  assert.throws(() => updatePlacement(page, frame, { parent_id: text }), /descendants|cycle/)
  assert.throws(() => updatePlacement(page, text, { rotation: 5 }), /flow/)
  assert.throws(() => updatePlacement(page, text, { flow: false }), /flow/)
  assert.throws(() => updatePlacement(page, text, { width: NaN }), /dimensions/)
  let parent = frame
  for (let i = 0; i < 4; i++) { page = addElement(page, 'frame', parent); parent = page.elements.at(-1)!.id }
  assert.throws(() => addElement(page, 'text', parent), /nesting|levels/)
})

test('folders preserve stable IDs, reject descendant moves and duplicate sibling names', () => {
  const folders = [{ id: 'a', name: 'Notes', parent_id: null }, { id: 'b', name: 'Trips', parent_id: 'a' }]
  assert.deepEqual(folderPath(folders, 'b').map(f => f.name), ['Notes', 'Trips'])
  assert.throws(() => validateFolders(folders.map(f => f.id === 'a' ? { ...f, parent_id: 'b' } : f)))
  assert.throws(() => validateFolders([...folders, { id: 'c', name: 'trips', parent_id: 'a' }]))
  validateFolders(folders.map(f => ({ ...f, name: f.name + ' renamed' })))
})

test('shared v2 fixture opens as an editable canvas without losing its fields', () => {
  const fixture: CanvasDocument = JSON.parse(readFileSync(new URL('../../../tests/contracts/journal-editor-v2.json', import.meta.url), 'utf8'))
  validateCanvas(fixture)
  assert.deepEqual(JSON.parse(JSON.stringify(fixture)), fixture)
})

test('nested reading order keeps children grouped independently of visual layers', async () => {
  const { reorderElement } = await import('../src/features/journal-editor/canvas.ts')
  let page = addElement(newCanvas(), 'frame', null)
  const frame = page.elements.at(-1)!.id
  page = addElement(page, 'text', null)
  const last = page.elements.at(-1)!.id
  page = addElement(page, 'text', frame)
  const child = page.elements.at(-1)!.id
  assert.deepEqual(page.reading_order.slice(-3), [frame, child, last])
  const order = [...page.reading_order]
  page = updatePlacement(page, child, { layer: 20 })
  assert.deepEqual(page.reading_order, order)
  page = reorderElement(page, frame, 1)
  assert.deepEqual(page.reading_order.slice(-3), [last, frame, child])
  validateCanvas(page)
})

test('unsupported stored images are rejected before opening an editor that cannot render them', () => {
  const photoPage = newCanvas()
  Object.assign(photoPage.elements[0], { type: 'photo', asset_id: crypto.randomUUID() })
  assert.throws(() => validateCanvas(photoPage), /not supported/)
  const backgroundPage = newCanvas()
  Object.assign(backgroundPage.background, { asset_id: crypto.randomUUID() })
  assert.throws(() => validateCanvas(backgroundPage), /not supported/)
})
