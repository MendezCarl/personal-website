import { validateCanvas, type CanvasDocument, type Placement } from './canvas.ts'

export type Box = { x: number; y: number; width: number; height: number }
export type AlignAction = 'left' | 'center' | 'right' | 'top' | 'middle' | 'bottom' | 'horizontal-gaps' | 'vertical-gaps'
export type Guide = { axis: 'x' | 'y'; position: number }

function bounds(boxes: Box[]): Box {
  const x = Math.min(...boxes.map(b => b.x)), y = Math.min(...boxes.map(b => b.y))
  return { x, y, width: Math.max(...boxes.map(b => b.x + b.width)) - x,
    height: Math.max(...boxes.map(b => b.y + b.height)) - y }
}

export function alignElements(document: CanvasDocument, ids: string[], boxes: Record<string, Box>, action: AlignAction, reference?: Box): CanvasDocument {
  const selection = [...new Set(ids)]
  if (!selection.length || selection.some(id => !document.desktop.placements[id] || !boxes[id])) throw new Error('Choose components to align.')
  const parent = document.desktop.placements[selection[0]].parent_id
  if (selection.some(id => document.desktop.placements[id].parent_id !== parent)) throw new Error('Choose components in the same page or frame.')
  const vertical = ['top', 'middle', 'bottom', 'vertical-gaps'].includes(action)
  if (vertical && selection.some(id => document.desktop.placements[id].flow)) throw new Error('Use flow spacing for flowing text and frames.')
  const next = structuredClone(document)
  const target = reference ?? bounds(selection.map(id => boxes[id]))
  if (action === 'horizontal-gaps' || action === 'vertical-gaps') {
    if (selection.length < 3) throw new Error('Choose at least three components to distribute.')
    const axis = action === 'horizontal-gaps' ? 'x' : 'y'
    const size = axis === 'x' ? 'width' : 'height'
    const sorted = selection.sort((a, b) => boxes[a][axis] - boxes[b][axis])
    const span = bounds(sorted.map(id => boxes[id]))
    const gap = (span[size] - sorted.reduce((sum, id) => sum + boxes[id][size], 0)) / (sorted.length - 1)
    if (gap < 0) throw new Error('Spread components farther apart before distributing their gaps.')
    let cursor = span[axis]
    for (const id of sorted) {
      next.desktop.placements[id][axis] = cursor
      cursor += boxes[id][size] + gap
    }
  } else {
    for (const id of selection) {
      const b = boxes[id], p = next.desktop.placements[id]
      if (action === 'left') p.x = target.x
      if (action === 'center') p.x = target.x + (target.width - b.width) / 2
      if (action === 'right') p.x = target.x + target.width - b.width
      if (action === 'top') p.y = target.y
      if (action === 'middle') p.y = target.y + (target.height - b.height) / 2
      if (action === 'bottom') p.y = target.y + target.height - b.height
    }
  }
  for (const id of selection) {
    const p = next.desktop.placements[id]
    p.x = Math.round(p.x * 100) / 100
    p.y = Math.round(p.y * 100) / 100
  }
  validateCanvas(next)
  return next
}

export function setFlowGap(document: CanvasDocument, ids: string[], gap: number): CanvasDocument {
  if (!ids.length || !Number.isFinite(gap) || gap < 0 || gap > 100000) throw new Error('Choose flow items and a nonnegative gap.')
  const next = structuredClone(document)
  const parent = document.desktop.placements[ids[0]]?.parent_id
  for (const id of ids) {
    const p = next.desktop.placements[id]
    if (!p?.flow || p.parent_id !== parent) throw new Error('Choose flowing components in the same page or frame.')
    p.y = gap
  }
  validateCanvas(next)
  return next
}

export function snapDrag(position: { x: number; y: number }, placement: Placement, box: Box, peers: Box[], grid: number, tolerance: { x: number; y: number }) {
  const guides: Guide[] = []
  function snap(axis: 'x' | 'y', size: 'width' | 'height', smart: boolean) {
    const value = position[axis]
    let result = Math.round(value / grid) * grid
    let distance = Infinity
    let nearestAnchor: number | null = null
    if (smart) for (const peer of peers) for (const anchor of [peer[axis], peer[axis] + peer[size] / 2, peer[axis] + peer[size]]) {
      for (const offset of [0, box[size] / 2, box[size]]) {
        const candidate = anchor - offset, delta = Math.abs(candidate - value)
        if (delta <= tolerance[axis] && delta < distance && (axis === 'x' || candidate >= 0)) {
          result = candidate
          distance = delta
          nearestAnchor = anchor
        }
      }
    }
    if (nearestAnchor !== null) guides.push({ axis, position: nearestAnchor })
    result = Math.round(result * 100) / 100
    return axis === 'y' ? Math.max(0, result) : result
  }
  return { x: snap('x', 'width', true), y: snap('y', 'height', !placement.flow), guides }
}
