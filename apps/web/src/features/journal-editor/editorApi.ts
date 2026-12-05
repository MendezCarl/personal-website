import type { CanvasDocument, Folder, LocalDraft } from './canvas'

export class EditorAPIError extends Error {
  status: number
  constructor(status: number, message: string) { super(message); this.status = status }
}
export type DraftRecord = {
  id: string; slug: string; version: number; title: string; document: CanvasDocument
  folder_id: string | null; folders: Folder[]; folders_etag: string
}
export type DraftIndex = {
  entries: { id: string; slug: string; version: number; title: string | null }[]
  folders: Folder[]; folders_etag: string
}
export async function editorRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/${path}`, { ...options, credentials: 'same-origin', cache: 'no-store' })
  if (!response.headers.get('content-type')?.includes('application/json') && response.status !== 204) {
    throw new EditorAPIError(503, 'The editor API is unavailable or has not been deployed.')
  }
  if (!response.ok) {
    const body = await response.json() as { detail?: unknown }
    throw new EditorAPIError(response.status, typeof body.detail === 'string' ? body.detail : 'Unable to save. Check the draft and try again.')
  }
  return response.status === 204 ? undefined as T : response.json() as Promise<T>
}
export async function saveDraft(draft: LocalDraft, current: { id: string | null; version: number; folders_etag: string }): Promise<DraftRecord> {
  // Refresh the CSRF token on every explicit save, including after signing in
  // again in another tab. No draft content goes into browser token storage.
  const session = await editorRequest<{ csrf_token: string }>('auth/session')
  return editorRequest<DraftRecord>(`editor/entries${current.id ? `/${current.id}` : ''}`, {
    method: current.id ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': session.csrf_token },
    body: JSON.stringify({ create_id: current.id ? null : draft.slug.replace(/^entry-/, ''), expected_version: current.version, title: draft.title, document: draft.document,
      folder_id: draft.folder_id, folders: draft.folders, folders_etag: current.folders_etag }),
  })
}
