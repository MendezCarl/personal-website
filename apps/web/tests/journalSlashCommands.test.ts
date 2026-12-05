import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getSchema } from '@tiptap/core'
import { EditorState, TextSelection } from '@tiptap/pm/state'
import { journalExtensions } from '../src/features/journal-editor/extensions.ts'
import { filterSlashCommands, matchSlashCommand } from '../src/features/journal-editor/slashCommands.ts'
import { addElement, insertCanvasBlock, newCanvas } from '../src/features/journal-editor/canvas.ts'
import { toStoredRichText } from '../src/features/journal-editor/richText.ts'

const schema = getSchema(journalExtensions())
function stateWith(text: string, type = 'paragraph', cursor = text.length + 1) {
  const doc = schema.node('doc', null, [schema.node(type, null, [schema.text(text)])])
  return EditorState.create({ doc, selection: TextSelection.create(doc, cursor) })
}

test('slash commands support aliases, filtering, and paragraph/whitespace boundaries', () => {
  assert.deepEqual(filterSlashCommands('add f').map(c => c.type), ['frame'])
  assert.deepEqual(filterSlashCommands('SHAPE').map(c => c.type), ['shape'])
  assert.equal(filterSlashCommands('').length, 3)
  assert.equal(filterSlashCommands('unrecognized').length, 0)
  assert.equal(matchSlashCommand(stateWith('/add frame'))?.query, 'add frame')
  assert.equal(matchSlashCommand(stateWith('Before /shape'))?.query, 'shape')
  for (const text of ['https://example.com/shape', 'path/shape', '/123', '/shape!']) {
    assert.equal(matchSlashCommand(stateWith(text)), null)
  }
  assert.equal(matchSlashCommand(stateWith('/shape', 'codeBlock')), null)
  const state = stateWith('/shape')
  assert.equal(matchSlashCommand(state.apply(state.tr.setSelection(TextSelection.create(state.doc, 1, 7)))), null)
  const marked = schema.node('doc', null, [schema.node('paragraph', null, [schema.text('/shape', [schema.mark('code')])])])
  assert.equal(matchSlashCommand(EditorState.create({doc: marked, selection: TextSelection.create(marked, 7)})), null)
})

test('insertion removes only the slash range and inserts after the source in its frame', () => {
  let page = addElement(newCanvas(), 'frame', null)
  const frame = page.elements.at(-1)!.id
  page = addElement(page, 'text', frame)
  const source = page.elements.at(-1)!.id
  page = addElement(page, 'text', frame)
  const following = page.elements.at(-1)!.id
  const state = stateWith('Before /shape after', 'paragraph', 14)
  const match = matchSlashCommand(state)!
  const transaction = state.tr.delete(match.from, match.to)
  const next = insertCanvasBlock(page, 'shape', source, toStoredRichText(transaction.doc.toJSON()))
  const inserted = next.elements.at(-1)!.id
  assert.deepEqual(next.reading_order.slice(-3), [source, inserted, following])
  assert.equal(next.desktop.placements[inserted].parent_id, frame)
  assert.equal(next.desktop.placements[inserted].flow, true)
  assert.equal(transaction.doc.textContent, 'Before  after')
  assert.equal(state.doc.textContent, 'Before /shape after')
  assert.equal(page.elements.length + 1, next.elements.length)
})

test('rejected frame insertion leaves the original text and canvas intact', () => {
  const page = newCanvas()
  const source = page.elements[0].id
  for (let i = 1; i < 200; i++) {
    const id = crypto.randomUUID()
    page.elements.push({ id, type: 'shape', shape: 'rectangle', color: '#ffffff' })
    page.reading_order.push(id)
    page.desktop.placements[id] = { x: 0, y: 0, width: 40, height: 40, rotation: 0, layer: 0, flow: false, parent_id: null }
  }
  const original = structuredClone(page)
  assert.throws(() => insertCanvasBlock(page, 'frame', source, { type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Keep me' }] }] }), /200/)
  assert.deepEqual(page, original)
})


test('a command-only block is replaced without leaving an empty section', () => {
  const page = newCanvas()
  const source = page.elements[0].id
  const next = insertCanvasBlock(page, 'frame', source, { type: 'doc', content: [{ type: 'paragraph' }] })
  assert.equal(next.elements.length, 1)
  assert.equal(next.elements[0].type, 'frame')
  assert.equal(next.elements.some(e => e.id === source), false)
  assert.deepEqual(next.reading_order, [next.elements[0].id])
})
