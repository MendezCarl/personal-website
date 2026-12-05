import { useState, type CSSProperties, type ReactNode } from 'react'
import { EditorContent, useEditor, useEditorState } from '@tiptap/react'
import { journalExtensions } from './extensions'
import { fromStoredRichText, isSafeLink, toStoredRichText } from './richText'
import { RichTextPreview } from './RichTextPreview'
import { initialText, journalSnapshot, type Design } from './snapshot'
import './journal-editor.css'

type Snapshot = ReturnType<typeof journalSnapshot>

export function JournalPreview() {
  const [document, setDocument] = useState(initialText)
  const [design, setDesign] = useState<Design>({
    background: '#fffdf7', accent: '#b45336', font: 'serif',
  })
  const [mode, setMode] = useState<'write' | 'read'>('write')
  const [width, setWidth] = useState<'desktop' | 'mobile'>('desktop')
  const [saved, setSaved] = useState<string | null>(null)
  const [notice, setNotice] = useState('No snapshot stored yet.')
  const [conversionError, setConversionError] = useState('')
  const [linkError, setLinkError] = useState('')
  const [showLink, setShowLink] = useState(false)
  const [href, setHref] = useState('')

  const editor = useEditor({
    extensions: journalExtensions(),
    content: fromStoredRichText(initialText),
    editorProps: { attributes: { 'aria-label': 'Journal text', role: 'textbox', 'aria-multiline': 'true' } },
    onUpdate: ({ editor }) => {
      try {
        setDocument(toStoredRichText(editor.getJSON()))
        setConversionError('')
        setNotice('Changes in this tab have not been stored in a snapshot.')
      } catch (error) {
        setConversionError(error instanceof Error ? error.message : 'Unsupported formatting.')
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

  function changeDesign(next: Partial<Design>) {
    setDesign(previous => ({ ...previous, ...next }))
    setNotice('Changes in this tab have not been stored in a snapshot.')
  }

  return (
    <main className="journalStudio">
      <header className="journalStudioHeader">
        <div><p className="journalEyebrow">THE JOURNAL / LOCAL PREVIEW</p><h1>A little room to create.</h1></div>
        <a href="/">Back to website ↗</a>
      </header>
      <p className="journalLocalNotice">Try writing and styling a page. Nothing is published or sent to a server.
        Refreshing or closing this tab clears your changes and snapshots.</p>
      <div className="journalStudioGrid">
        <section className="journalWorkspace" aria-label="Journal workspace">
          <div className="journalViewControls">
            <div role="group" aria-label="Editor view">
              <button type="button" aria-pressed={mode === 'write'} onClick={() => setMode('write')}>Write</button>
              <button type="button" aria-pressed={mode === 'read'} onClick={() => setMode('read')}>Read preview</button>
            </div>
            <div role="group" aria-label="Page width">
              <button type="button" aria-pressed={width === 'desktop'} onClick={() => setWidth('desktop')}>Wide</button>
              <button type="button" aria-pressed={width === 'mobile'} onClick={() => setWidth('mobile')}>Phone</button>
            </div>
          </div>
          <div className="journalPaperWrap">
            <article className={`journalPaper journalPaper-${width} journalFont-${design.font}`}
              style={{ background: design.background, '--journal-accent': design.accent } as CSSProperties}>
              <div className="journalPaperLabel">FIELD NOTES <span>01 / YOUR STORY</span></div>
              <div hidden={mode !== 'write'}>
                <div className="journalToolbar" role="group" aria-label="Text formatting">
                  <label className="journalScreenReader" htmlFor="journal-heading">Text style</label>
                  <select id="journal-heading" value={state?.heading ?? 'paragraph'} disabled={!editor}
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
                  <label htmlFor="journal-link">Link address <small>(leave blank to remove)</small></label>
                  <input id="journal-link" type="text" inputMode="url" value={href}
                    onChange={event => setHref(event.target.value)} placeholder="https://example.com" />
                  <button type="submit">Apply link</button>
                  <button type="button" onClick={() => { setShowLink(false); setLinkError('') }}>Cancel</button>
                </form>}
                {linkError && <p className="journalError" role="alert">{linkError}</p>}
                <EditorContent editor={editor} className="journalText" />
              </div>
              {mode === 'read' && <div className="journalText journalReadPreview"><RichTextPreview document={document} /></div>}
              <footer className="journalPaperFooter">a moment, kept.</footer>
            </article>
          </div>
        </section>
        <aside className="journalDesign" aria-label="Entry design">
          <p className="journalEyebrow">MAKE IT YOURS</p><h2>Page details</h2>
          <label htmlFor="journal-background">Paper color</label>
          <div className="journalColor"><input id="journal-background" type="color" value={design.background}
            onChange={event => changeDesign({ background: event.target.value })} /><span>{design.background}</span></div>
          <label htmlFor="journal-accent">Accent color</label>
          <div className="journalColor"><input id="journal-accent" type="color" value={design.accent}
            onChange={event => changeDesign({ accent: event.target.value })} /><span>{design.accent}</span></div>
          <label htmlFor="journal-font">Writing style</label>
          <select id="journal-font" value={design.font} onChange={event => changeDesign({ font: event.target.value as Design['font'] })}>
            <option value="serif">Bookish / serif</option><option value="sans">Clean / sans serif</option><option value="mono">Typewriter / mono</option>
          </select>
          <hr />
          <h3>Try a round trip</h3>
          <p>Store a snapshot, make an edit, then reopen it to check your text and page design.</p>
          <button className="journalPrimary" type="button" disabled={!editor || Boolean(conversionError)} onClick={() => {
            setSaved(JSON.stringify(journalSnapshot(document, design)))
            setNotice('Snapshot stored in memory for this tab.')
          }}>Store snapshot</button>
          <button type="button" disabled={!saved || !editor} onClick={() => {
            if (!saved || !editor) return
            const snapshot = JSON.parse(saved) as Snapshot
            const restored = snapshot.elements[0].document
            editor.commands.setContent(fromStoredRichText(restored))
            setDocument(restored)
            setDesign({
              background: snapshot.background.color,
              accent: snapshot.accent_color,
              font: snapshot.font,
            })
            setConversionError('')
            setNotice('Snapshot reopened with its saved text and design.')
          }}>Reopen snapshot</button>
          <p className="journalStatus" role="status">{notice}</p>
          {conversionError && <p className="journalError" role="alert">{conversionError} Your current text remains in the editor; snapshots are paused.</p>}
          <p className="journalNext">Photos, stickers, free positioning, and publishing will follow in separate steps.</p>
        </aside>
      </div>
    </main>
  )
}
