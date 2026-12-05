import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { getSchema } from '@tiptap/core'
import { journalExtensions } from '../src/features/journal-editor/extensions.ts'
import { fromStoredRichText, isSafeLink, toStoredRichText, type RichNode } from '../src/features/journal-editor/richText.ts'
import { journalSnapshot } from '../src/features/journal-editor/snapshot.ts'

const fixture = JSON.parse(readFileSync(new URL('../../../tests/contracts/journal-editor-v1.json', import.meta.url), 'utf8'))
const stored: RichNode = fixture.elements[0].document
const schema = getSchema(journalExtensions())

test('every supported rich-text node and mark survives Tiptap schema serialization', () => {
  const loaded = schema.nodeFromJSON(fromStoredRichText(stored))
  loaded.check()
  const saved = toStoredRichText(loaded.toJSON())
  assert.deepEqual(saved, stored)
  assert.deepEqual(toStoredRichText(schema.nodeFromJSON(fromStoredRichText(saved)).toJSON()), saved)
})

test('a complete journal snapshot matches the backend-validated shared fixture', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(journalSnapshot(stored, {
    background: '#fffdf7', accent: '#b45336', font: 'serif',
  }))), fixture)
})

test('backend defaults and empty documents reopen as editable content', () => {
  const empty = fromStoredRichText({ type: 'doc', text: null, level: null, marks: [], content: [] })
  const node = schema.nodeFromJSON(empty)
  node.check()
  assert.deepEqual(toStoredRichText(node.toJSON()), { type: 'doc', content: [{ type: 'paragraph' }] })
})

test('unsupported formatting is rejected rather than silently discarded', () => {
  assert.throws(() => toStoredRichText({ type: 'doc', content: [{ type: 'image', attrs: { src: 'https://example.com/image.jpg' } }] }))
  assert.throws(() => toStoredRichText({ type: 'doc', content: [{ type: 'orderedList', attrs: { start: 7 } }] }), /start at 1/)
  assert.throws(() => toStoredRichText({ type: 'doc', content: [{ type: 'codeBlock', attrs: { language: 'python' } }] }), /language label/)
  assert.throws(() => toStoredRichText({ type: 'doc', content: [{ type: 'paragraph', attrs: { style: 'color:red' } }] }))
  assert.throws(() => toStoredRichText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'underlined', marks: [{ type: 'underline' }] }] }] }))
  assert.throws(() => toStoredRichText({ type: 'doc', content: [{ type: 'text', text: 'invalid nesting' }] }))
})

test('stored structures that Tiptap cannot represent are rejected', () => {
  assert.throws(() => fromStoredRichText({ type: 'doc', content: [{ type: 'listItem', content: [{ type: 'heading', level: 2 }] }] }))
  assert.throws(() => fromStoredRichText({ type: 'doc', content: [{ type: 'bulletList' }] }))
  assert.throws(() => fromStoredRichText({ type: 'doc', content: [{ type: 'codeBlock', content: [{ type: 'text', text: 'code', marks: [{ type: 'bold' }] }] }] }))
})

test('unsafe links cannot enter a stored document or reopen in an editor', () => {
  for (const href of ['javascript:alert(1)', 'data:text/html,hello', '//example.com', 'https://user:pass@example.com', 'https://example.com/a b', '']) {
    assert.equal(isSafeLink(href), false)
    assert.throws(() => fromStoredRichText({ type: 'doc', content: [{ type: 'paragraph', content: [
      { type: 'text', text: 'link', marks: [{ type: 'link', href }] },
    ] }] }))
  }
  assert.equal(isSafeLink('https://example.com/path?q=hello#notes'), true)
  assert.equal(isSafeLink('http://localhost:8000'), true)
})

test('depth and text-size limits fail safely before a snapshot is stored', () => {
  assert.throws(() => toStoredRichText({ type: 'doc', content: [{ type: 'paragraph', content: [{ type: 'text', text: 'x'.repeat(100_001) }] }] }))
  let nested: RichNode = { type: 'paragraph' }
  for (let i = 0; i < 20; i++) nested = { type: 'blockquote', content: [nested] }
  assert.throws(() => fromStoredRichText({ type: 'doc', content: [nested] }), /deeply nested/)
})

test('the editing schema excludes formatting outside the storage contract', () => {
  assert.equal(schema.marks.underline, undefined)
  assert.equal(schema.nodes.image, undefined)
})
