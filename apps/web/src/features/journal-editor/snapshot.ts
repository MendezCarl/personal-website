import type { RichNode } from './richText.ts'

export const TEXT_ELEMENT_ID = 'd17f4138-dffc-49f2-8bfa-8db6d1c9d292'

export type Design = {
  background: string
  accent: string
  font: 'serif' | 'sans' | 'mono'
}

export const initialText: RichNode = {
  type: 'doc',
  content: [
    { type: 'heading', level: 1, content: [{ type: 'text', text: 'A page worth keeping.' }] },
    { type: 'paragraph', content: [
      { type: 'text', text: 'Little moments, big ideas, and everything in between. ' },
      { type: 'text', text: 'Start your story here.', marks: [{ type: 'italic' }] },
    ] },
  ],
}

export function journalSnapshot(document: RichNode, design: Design) {
  if (![design.background, design.accent].every(color => /^#[0-9a-f]{6}$/i.test(color))) {
    throw new Error('Design colors must be six-digit hex values.')
  }
  return {
    schema_version: 1,
    background: { color: design.background },
    accent_color: design.accent,
    font: design.font,
    elements: [{ id: TEXT_ELEMENT_ID, type: 'text', document }],
    desktop: {
      canvas_width: 1200, min_height: 800,
      placements: { [TEXT_ELEMENT_ID]: { x: 80, y: 80, width: 1040, height: 300 } },
    },
    mobile: {
      canvas_width: 390, min_height: 800,
      placements: { [TEXT_ELEMENT_ID]: { x: 24, y: 40, width: 342, height: 300 } },
    },
    reading_order: [TEXT_ELEMENT_ID],
  }
}
