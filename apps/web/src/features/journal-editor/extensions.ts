import StarterKit from '@tiptap/starter-kit'
import { isSafeLink } from './richText.ts'

// Keep the editing schema within the server's supported rich-text subset.
export function journalExtensions() {
  return [StarterKit.configure({
    underline: false,
    trailingNode: false,
    hardBreak: { keepMarks: false },
    link: {
      openOnClick: false,
      autolink: false,
      linkOnPaste: false,
      isAllowedUri: url => isSafeLink(url),
      HTMLAttributes: { rel: 'noopener noreferrer', target: '_blank' },
    },
  })]
}
