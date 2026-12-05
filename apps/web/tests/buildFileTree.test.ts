import assert from 'node:assert/strict'
import { test } from 'node:test'
import { buildFileTree } from '../src/features/entries/buildFileTree.ts'

test('empty content produces an empty tree', () => {
  assert.deepEqual(buildFileTree({}), [])
})

test('root entries retain their Markdown content', () => {
  assert.deepEqual(buildFileTree({ 'hello.md': '# Hello' }), [
    { name: 'hello', type: 'file', content: '# Hello' },
  ])
})

test('entries are grouped by folder, preserving input order', () => {
  assert.deepEqual(buildFileTree({
    'travel/first.md': 'one',
    'projects/site.md': 'two',
    'travel/second.md': 'three',
  }), [
    {
      name: 'travel', type: 'folder', children: [
        { name: 'first', type: 'file', content: 'one' },
        { name: 'second', type: 'file', content: 'three' },
      ],
    },
    {
      name: 'projects', type: 'folder', children: [
        { name: 'site', type: 'file', content: 'two' },
      ],
    },
  ])
})
