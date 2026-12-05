import { buildFileTree } from './buildFileTree'

const modules = import.meta.glob('../../content/**/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

const files = Object.fromEntries(
  Object.entries(modules).map(([path, content]) => [
    path.replace('../../content/', ''),
    content,
  ]),
)

export const fileTree = buildFileTree(files)
