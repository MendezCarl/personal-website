import type { ReactNode } from 'react'
import { isSafeLink, type RichNode } from './richText'

function renderNode(node: RichNode, key: number): ReactNode {
  const children = node.content?.map(renderNode)
  switch (node.type) {
    case 'doc': return <div key={key}>{children}</div>
    case 'paragraph': return <p key={key}>{children ?? <br />}</p>
    case 'heading': {
      const Heading = `h${node.level}` as 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6'
      return <Heading key={key}>{children}</Heading>
    }
    case 'bulletList': return <ul key={key}>{children}</ul>
    case 'orderedList': return <ol key={key}>{children}</ol>
    case 'listItem': return <li key={key}>{children}</li>
    case 'blockquote': return <blockquote key={key}>{children}</blockquote>
    case 'codeBlock': return <pre key={key}><code>{children}</code></pre>
    case 'horizontalRule': return <hr key={key} />
    case 'hardBreak': return <br key={key} />
    case 'text': {
      let text: ReactNode = node.text
      for (const mark of node.marks ?? []) {
        switch (mark.type) {
          case 'bold': text = <strong>{text}</strong>; break
          case 'italic': text = <em>{text}</em>; break
          case 'strike': text = <s>{text}</s>; break
          case 'code': text = <code>{text}</code>; break
          case 'link':
            if (mark.href && isSafeLink(mark.href)) {
              text = <a href={mark.href} target="_blank" rel="noopener noreferrer">{text}</a>
            }
        }
      }
      return <span key={key}>{text}</span>
    }
  }
}

export function RichTextPreview({ document }: { document: RichNode }) {
  return renderNode(document, 0)
}
