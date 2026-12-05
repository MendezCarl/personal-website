import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { filterSlashCommands, matchSlashCommand, type SlashCommand, type SlashMatch } from './slashCommands'
import type { Editor } from '@tiptap/core'
import { journalExtensions } from './extensions'
import { fromStoredRichText, isSafeLink, toStoredRichText, type RichNode } from './richText'

export function TextBlockEditor({ id, document, selected, toolbarHost, focusOnMount, onInsert, onChange, onError }: {
  id: string; document: RichNode; selected: boolean; toolbarHost: HTMLElement | null
  focusOnMount: boolean; onInsert: (type: SlashCommand['type'], document: RichNode) => boolean
  onChange: (document: RichNode) => void; onError: (error: string) => void
}) {
  const [linkError, setLinkError] = useState('')
  const [showLink, setShowLink] = useState(false)
  const [href, setHref] = useState('')
  type SlashMenu = SlashMatch & { left: number; top: number; active: number }
  const [slash, setSlash] = useState<SlashMenu | null>(null)
  const slashRef = useRef<SlashMenu | null>(null)
  const dismissed = useRef('')
  const slashOpen = slash !== null
  useEffect(() => {
    if (!slashOpen) return
    const dismiss = () => { slashRef.current = null; setSlash(null) }
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('resize', dismiss)
    return () => {
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('resize', dismiss)
    }
  }, [slashOpen])

  function showSlash(value: SlashMenu | null) {
    slashRef.current = value
    setSlash(value)
  }
  function refreshSlash(editor: Editor) {
    const match = editor.isFocused ? matchSlashCommand(editor.state) : null
    const key = match ? `${match.from}:${match.to}:${match.query}` : ''
    if (!match) { dismissed.current = ''; showSlash(null); return }
    if (dismissed.current === key) { showSlash(null); return }
    dismissed.current = ''
    const previous = slashRef.current
    const choices = filterSlashCommands(match.query)
    const coords = editor.view.coordsAtPos(match.to)
    const height = Math.max(1, choices.length) * 70 + 44
    showSlash({ ...match, active: previous?.query === match.query ? Math.min(previous.active, Math.max(0, choices.length - 1)) : 0,
      left: Math.max(8, Math.min(coords.left, window.innerWidth - 300)),
      top: coords.bottom + height + 8 < window.innerHeight ? coords.bottom + 6 : Math.max(8, coords.top - height),
    })
  }
  function runSlash(editor: Editor, command: SlashCommand) {
    const match = matchSlashCommand(editor.state)
    if (!match) return
    try {
      const transaction = editor.state.tr.delete(match.from, match.to)
      const text = toStoredRichText(transaction.doc.toJSON())
      // Prepare and validate the canvas before removing any typed command.
      if (!onInsert(command.type, text)) return
      editor.view.dispatch(transaction)
      showSlash(null)
      if (command.type !== 'text') editor.commands.blur()
    } catch (error) {
      onError(error instanceof Error ? error.message : 'Unable to insert block.')
    }
  }

  const editor = useEditor({
    extensions: journalExtensions(),
    content: fromStoredRichText(document),
    editorProps: {
      attributes: () => {
        const menu = slashRef.current
        const active = menu ? filterSlashCommands(menu.query)[menu.active] : null
        return {
          'aria-label': 'Journal text', role: 'textbox', 'aria-multiline': 'true', 'aria-haspopup': 'listbox',
          ...(menu ? { 'aria-controls': `journal-commands-${id}` } : {}),
          ...(active ? { 'aria-activedescendant': `journal-command-${id}-${active.type}` } : {}),
        }
      },
      handleKeyDown: (view, event) => {
        if (event.isComposing || view.composing) return false
        const menu = slashRef.current
        if (!menu) return false
        const commands = filterSlashCommands(menu.query)
        if (event.key === 'Escape') {
          dismissed.current = `${menu.from}:${menu.to}:${menu.query}`
          showSlash(null)
          return true
        }
        if (commands.length && (event.key === 'ArrowDown' || event.key === 'ArrowUp')) {
          const active = (menu.active + (event.key === 'ArrowDown' ? 1 : -1) + commands.length) % commands.length
          showSlash({ ...menu, active })
          return true
        }
        if (commands.length && event.key === 'Enter' && !event.shiftKey && editor) {
          runSlash(editor, commands[menu.active])
          return true
        }
        return false
      },
    },
    onCreate: ({ editor }) => { if (focusOnMount) editor.commands.focus('all') },
    onTransaction: ({ editor }) => refreshSlash(editor),
    onFocus: ({ editor }) => refreshSlash(editor),
    onBlur: () => showSlash(null),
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
    {selected && slash && createPortal(<div className="journalSlashMenu" style={{ left: slash.left, top: slash.top }}
      onWheel={() => showSlash(null)}>
      <div className="journalSlashMenuTitle">Add a block <small>↑ ↓ · Enter · Esc</small></div>
      <div role="listbox" aria-label="Insert block" id={`journal-commands-${id}`}>
        {filterSlashCommands(slash.query).map((command, index) => <button type="button" role="option"
          aria-selected={slash.active === index} id={`journal-command-${id}-${command.type}`} key={command.type} tabIndex={-1}
          onMouseDown={event => event.preventDefault()}
          onMouseEnter={() => showSlash({ ...slash, active: index })}
          onClick={event => { event.stopPropagation(); if (editor) runSlash(editor, command) }}>
          <span>{command.label}<code>{command.command}</code></span><small>{command.description}</small>
        </button>)}
      </div>
      {!filterSlashCommands(slash.query).length && <p role="status">No matching blocks. Press Esc to keep writing.</p>}
    </div>, window.document.body)}
  </>
}
