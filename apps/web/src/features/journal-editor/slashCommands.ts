import type { EditorState } from '@tiptap/pm/state'

export const slashCommands = [
  { type: 'text', label: 'Text block', command: '/text', aliases: ['text', 'add text', 'text block'], description: 'A new block for writing.' },
  { type: 'frame', label: 'Frame', command: '/add frame', aliases: ['frame', 'add frame'], description: 'A mini page with its own background and contents.' },
  { type: 'shape', label: 'Shape', command: '/shape', aliases: ['shape', 'add shape'], description: 'A movable decorative shape.' },
] as const
export type SlashCommand = typeof slashCommands[number]
export type SlashMatch = { from: number; to: number; query: string }

export function matchSlashCommand(state: EditorState): SlashMatch | null {
  const { empty, $from, from } = state.selection
  if (!empty || $from.parent.type.name !== 'paragraph'
    || $from.marks().some(mark => mark.type.name === 'code' || mark.type.name === 'link')) return null
  const before = $from.parent.textBetween(0, $from.parentOffset, '\n', '\ufffc')
  const match = before.match(/(?:^|\s)(\/[a-zA-Z ]{0,32})$/)
  if (!match) return null
  return { from: from - match[1].length, to: from, query: match[1].slice(1).toLowerCase().trimStart() }
}

export function filterSlashCommands(query: string): SlashCommand[] {
  const normalized = query.trim().toLowerCase().replace(/\s+/g, ' ')
  return slashCommands.filter(command => command.aliases.some(alias => alias.startsWith(normalized)))
}
