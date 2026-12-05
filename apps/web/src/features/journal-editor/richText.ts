import type { JSONContent } from '@tiptap/core'

export type RichMark = {
  type: 'bold' | 'italic' | 'strike' | 'code' | 'link'
  href?: string | null
}

export type RichNode = {
  type: 'doc' | 'paragraph' | 'heading' | 'text' | 'hardBreak' | 'bulletList'
    | 'orderedList' | 'listItem' | 'blockquote' | 'codeBlock' | 'horizontalRule'
  content?: RichNode[]
  text?: string | null
  marks?: RichMark[]
  level?: number | null
}

const children: Record<string, readonly string[]> = {
  doc: ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock', 'horizontalRule'],
  paragraph: ['text', 'hardBreak'],
  heading: ['text', 'hardBreak'],
  bulletList: ['listItem'],
  orderedList: ['listItem'],
  listItem: ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock', 'horizontalRule'],
  blockquote: ['paragraph', 'heading', 'bulletList', 'orderedList', 'blockquote', 'codeBlock', 'horizontalRule'],
  codeBlock: ['text'],
  text: [],
  hardBreak: [],
  horizontalRule: [],
}

export function isSafeLink(href: string): boolean {
  if (!/^https?:\/\//i.test(href) || href.length > 2048 || /\s/.test(href)) return false
  try {
    const url = new URL(href)
    return Boolean(url.hostname) && !url.username && !url.password
  } catch {
    return false
  }
}

/** Convert editor JSON to our versioned contract; reject unsupported semantics. */
export function toStoredRichText(document: JSONContent): RichNode {
  let count = 0
  const visit = (node: JSONContent, depth: number): RichNode => {
    if (++count > 4000 || depth > 12) throw new Error('This text block is too complex.')
    if (!node.type || !Object.hasOwn(children, node.type)) {
      throw new Error(`Unsupported text node: ${node.type ?? 'unknown'}`)
    }
    if ((node.content?.length ?? 0) > 1000) throw new Error('Too many text nodes.')
    const result: RichNode = { type: node.type as RichNode['type'] }
    const attrs = node.attrs ?? {}
    const allowedAttrs = node.type === 'heading' ? ['level']
      : node.type === 'orderedList' ? ['start', 'type']
        : node.type === 'codeBlock' ? ['language'] : []
    if (Object.keys(attrs).some(key => !allowedAttrs.includes(key))) {
      throw new Error('Unsupported text formatting attributes.')
    }
    if (node.type === 'heading') {
      if (!Number.isInteger(attrs.level) || attrs.level < 1 || attrs.level > 6) {
        throw new Error('Headings require a level from 1 to 6.')
      }
      result.level = attrs.level
    }
    if (node.type === 'orderedList' && (
      (attrs.start != null && attrs.start !== 1) || attrs.type != null
    )) throw new Error('Numbered lists currently need to start at 1 with default numbering.')
    if (node.type === 'codeBlock' && attrs.language) {
      throw new Error('Code blocks currently support plain code without a language label.')
    }
    if (['bulletList', 'orderedList', 'listItem', 'blockquote'].includes(node.type) && !node.content?.length) {
      throw new Error('Lists and quotes require content.')
    }
    if (node.type === 'listItem' && node.content?.[0]?.type !== 'paragraph') {
      throw new Error('List items must start with a paragraph.')
    }
    if (node.type === 'codeBlock' && node.content?.some(child => child.marks?.length)) {
      throw new Error('Code blocks cannot contain inline formatting marks.')
    }
    if (node.type === 'text') {
      if (!node.text || node.text.length > 100_000) throw new Error('Invalid text length.')
      result.text = node.text
    } else if (node.text != null || node.marks?.length) {
      throw new Error('Formatting marks can only be applied to text.')
    }
    if (node.marks?.length) {
      if (node.marks.length > 5) throw new Error('Too many text formatting marks.')
      result.marks = node.marks.map(mark => {
        if (!['bold', 'italic', 'strike', 'code', 'link'].includes(mark.type)) {
          throw new Error(`Unsupported text mark: ${mark.type}`)
        }
        if (mark.type === 'link') {
          if (typeof mark.attrs?.href !== 'string' || !isSafeLink(mark.attrs.href)) {
            throw new Error('Links must use an HTTP(S) address without credentials.')
          }
          return { type: 'link', href: mark.attrs.href }
        }
        if (Object.keys(mark.attrs ?? {}).length) {
          throw new Error('Unsupported formatting mark attributes.')
        }
        return { type: mark.type as RichMark['type'] }
      })
    }
    if (node.content?.length) {
      result.content = node.content.map(child => {
        if (!child.type || !children[node.type!].includes(child.type)) {
          throw new Error('Unsupported text nesting.')
        }
        return visit(child, depth + 1)
      })
    }
    return result
  }
  const result = visit(document, 0)
  if (result.type !== 'doc') throw new Error('Text blocks must start with a document.')
  if (new TextEncoder().encode(JSON.stringify(result)).length > 500_000) {
    throw new Error('This text block is too large.')
  }
  return result
}

/** Restore backend defaults without passing raw HTML to the editor. */
export function fromStoredRichText(document: RichNode): JSONContent {
  const visit = (node: RichNode, depth: number): JSONContent => {
    if (depth > 12) throw new Error('This text block is too deeply nested.')
    const result: JSONContent = { type: node.type }
    if (node.text != null) result.text = node.text
    if (node.type === 'heading') result.attrs = { level: node.level }
    if (node.content?.length) result.content = node.content.map(child => visit(child, depth + 1))
    if (node.marks?.length) {
      result.marks = node.marks.map(mark => mark.type === 'link'
        ? { type: mark.type, attrs: { href: mark.href } }
        : { type: mark.type })
    }
    return result
  }
  const result = visit(document, 0)
  // Validate reconstructed content before an editor can render its links or nodes.
  toStoredRichText(result)
  if (!result.content?.length) result.content = [{ type: 'paragraph' }]
  return result
}
