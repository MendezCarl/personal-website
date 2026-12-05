import assert from 'node:assert/strict'
import { test } from 'node:test'
import { editorRequest, saveDraft, EditorAPIError } from '../src/features/journal-editor/editorApi.ts'
import type { LocalDraft } from '../src/features/journal-editor/canvas.ts'

// Test the network boundary, including expired sessions and stale saves.
test('save obtains a fresh CSRF token and preserves a stable creation identity', async () => {
  const original = globalThis.fetch
  const calls: { path: string; options?: RequestInit }[] = []
  const id = 'abc00000-0000-4000-8000-000000000001'
  const draft = { slug: `entry-${id}`, title: 'A draft', folder_id: null, folders: [], document: { schema_version: 2 } } as unknown as LocalDraft
  const before = JSON.stringify(draft)
  globalThis.fetch = async (path, options) => {
    calls.push({ path: String(path), options })
    if (String(path).endsWith('/auth/session')) return Response.json({ csrf_token: `fresh-${calls.length}` })
    return Response.json({ id, version: 1 })
  }
  try {
    await saveDraft(draft, { id: null, version: 0, folders_etag: 'folder-state' })
    await saveDraft(draft, { id: null, version: 0, folders_etag: 'folder-state' })
    assert.equal(calls[1].options?.credentials, 'same-origin')
    assert.equal(calls[1].options?.cache, 'no-store')
    assert.equal(new Headers(calls[1].options?.headers).get('X-CSRF-Token'), 'fresh-1')
    assert.equal(new Headers(calls[3].options?.headers).get('X-CSRF-Token'), 'fresh-3')
    assert.equal(JSON.parse(String(calls[1].options?.body)).create_id, id)
    assert.equal(JSON.parse(String(calls[3].options?.body)).create_id, id)
    assert.equal(JSON.stringify(draft), before)
  } finally { globalThis.fetch = original }
})

test('conflicts and expired sessions propagate without changing the draft or retrying writes', async () => {
  const original = globalThis.fetch
  const draft = { slug: 'entry-test', title: 'Keep my edits', folder_id: null, folders: [], document: {} } as LocalDraft
  const before = JSON.stringify(draft)
  let writes = 0
  globalThis.fetch = async path => {
    if (String(path).endsWith('/auth/session')) return Response.json({ csrf_token: 'csrf' })
    writes++
    return Response.json({ detail: 'Newer revision exists' }, { status: 409 })
  }
  try {
    await assert.rejects(saveDraft(draft, { id: 'existing', version: 4, folders_etag: 'etag' }),
      error => error instanceof EditorAPIError && error.status === 409)
    assert.equal(writes, 1)
    assert.equal(JSON.stringify(draft), before)
    globalThis.fetch = async () => Response.json({ detail: 'Session expired' }, { status: 401 })
    await assert.rejects(saveDraft(draft, { id: 'existing', version: 4, folders_etag: 'etag' }),
      error => error instanceof EditorAPIError && error.status === 401)
    assert.equal(JSON.stringify(draft), before)
    globalThis.fetch = async () => new Response('<html>static fallback</html>', { headers: { 'Content-Type': 'text/html' } })
    await assert.rejects(editorRequest('auth/session'), error => error instanceof EditorAPIError && error.status === 503)
  } finally { globalThis.fetch = original }
})
