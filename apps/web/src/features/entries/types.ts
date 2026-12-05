export type FileEntry = {
  name: string
  type: 'folder' | 'file'
  children?: FileEntry[]
  content?: string
}
