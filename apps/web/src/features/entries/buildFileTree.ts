import type { FileEntry } from './types.ts'

// Keep loading (Vite today, API later) separate from the tree representation.
export function buildFileTree(files: Record<string, string>): FileEntry[] {
  const folderMap = new Map<string, FileEntry>()
  const root: FileEntry[] = []

  for (const [path, content] of Object.entries(files)) {
    const parts = path.replace(/\.md$/, '').split('/')
    const name = parts[parts.length - 1]

    if (parts.length === 1) {
      root.push({ name, type: 'file', content })
    } else {
      const folderName = parts[0]
      let folder = folderMap.get(folderName)
      if (!folder) {
        folder = { name: folderName, type: 'folder', children: [] }
        folderMap.set(folderName, folder)
        root.push(folder)
      }
      folder.children!.push({ name, type: 'file', content })
    }
  }

  return root
}
