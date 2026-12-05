import { useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { journalExtensions } from './extensions'
import { fromStoredRichText, isSafeLink, toStoredRichText, type RichNode } from './richText'

export function TextBlockEditor({ id, document, selected, toolbarHost, onChange, onError }: {
  id: string; document: RichNode; selected: boolean; toolbarHost: HTMLElement | null
  onChange: (document: RichNode) => void; onError: (error: string) => void
}) {
  const [linkError, setLinkError] = useState('')
  const [showLink, setShowLink] = useState(false)
  const [href, setHref] = useState('')

  const editor = useEditor({
    extensions: journalExtensions(),
    content: fromStoredRichText(document),
    editorProps: { attributes: { 'aria-label': 'Journal text', role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: ({ editor }) => {
      try {
        onChange(toStoredRichText(editor.getJSON()))
        onError('')
      } catch (error) {
        onError(error instanceof Error ? error.message : 'Unsupported formatting.')
      }
    },
  })
  const state = useEditorState({
    editor,
    selector: ({ editor }) => editor ? {
      bold: editor.isActive('bold'), italic: editor.isActive('italic'),
      strike: editor.isActive('strike'), code: editor.isActive('code'),
      bulletList: editor.isActive('bulletList'), orderedList: editor.isActive('orderedList'),
      blockquote: editor.isActive('blockquote'), codeBlock: editor.isActive('codeBlock'),
      link: editor.isActive('link'),
      heading: editor.isActive('heading') ? String(editor.getAttributes('heading').level) : 'paragraph',
      undo: editor.can().undo(), redo: editor.can().redo(),
    } : null,
  })

  function tool(label: string, content: ReactNode, action: () => void, active = false, disabled = false) {
    return <button type="button" aria-label={label} title={label} aria-pressed={active}
      disabled={!editor || disabled} onMouseDown={event => event.preventDefault()} onClick={action}>
      {content}
    </button>
  }

  return <>
    {selected && toolbarHost && createPortal(<div className="journalActiveToolbar">
    <div className="journalToolbar" role="group" aria-label="Text formatting">
      <label className="journalScreenReader" htmlFor={`journal-heading-${id}`}>Text style</label>
      <select id={`journal-heading-${id}`} value={state?.heading ?? 'paragraph'} disabled={!editor}
        onChange={event => {
          if (event.target.value === 'paragraph') editor?.chain().focus().setParagraph().run()
          else editor?.chain().focus().setHeading({ level: Number(event.target.value) as 1 | 2 | 3 | 4 | 5 | 6 }).run()
        }}>
        <option value="paragraph">Paragraph</option>
        {[1, 2, 3, 4, 5, 6].map(level => <option key={level} value={level}>Heading {level}</option>)}
      </select>
      {tool('Bold', <b>B</b>, () => editor?.chain().focus().toggleBold().run(), state?.bold)}
      {tool('Italic', <i>I</i>, () => editor?.chain().focus().toggleItalic().run(), state?.italic)}
      {tool('Strikethrough', <s>S</s>, () => editor?.chain().focus().toggleStrike().run(), state?.strike)}
      {tool('Inline code', '< >', () => editor?.chain().focus().toggleCode().run(), state?.code)}
      {tool('Bullet list', '• List', () => editor?.chain().focus().toggleBulletList().run(), state?.bulletList)}
      {tool('Numbered list', '1. List', () => editor?.chain().focus().toggleOrderedList().run(), state?.orderedList)}
      {tool('Quote', '“ ”', () => editor?.chain().focus().toggleBlockquote().run(), state?.blockquote)}
      {tool('Code block', '{ }', () => editor?.chain().focus().toggleCodeBlock().run(), state?.codeBlock)}
      {tool('Divider', '―', () => editor?.chain().focus().setHorizontalRule().run())}
      {tool('Edit link', 'Link', () => {
        setHref(editor?.getAttributes('link').href ?? '')
        setLinkError('')
        setShowLink(previous => !previous)
      }, state?.link)}
      {tool('Undo', '↶', () => editor?.chain().focus().undo().run(), false, !state?.undo)}
      {tool('Redo', '↷', () => editor?.chain().focus().redo().run(), false, !state?.redo)}
    </div>
    {showLink && <form className="journalLinkForm" onSubmit={event => {
      event.preventDefault()
      if (href && !isSafeLink(href)) {
        setLinkError('Use a full http:// or https:// link without spaces or credentials.')
        return
      }
      if (href) editor?.chain().focus().extendMarkRange('link').setLink({ href }).run()
      else editor?.chain().focus().extendMarkRange('link').unsetLink().run()
      setLinkError('')
      setShowLink(false)
    }}>
      <label htmlFor={`journal-link-${id}`}>Link address <small>(leave blank to remove)</small></label>
      <input id={`journal-link-${id}`} type="text" inputMode="url" value={href}
        onChange={event => setHref(event.target.value)} placeholder="https://example.com" />
      <button type="submit">Apply link</button>
      <button type="button" onClick={() => { setShowLink(false); setLinkError('') }}>Cancel</button>
    </form>}
    {linkError && <p className="journalError" role="alert">{linkError}</p>}
    </div>, toolbarHost)}
    <EditorContent editor={editor} className="journalText" />
  </>
}
