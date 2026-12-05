import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addElement, newCanvas, updatePlacement } from '../src/features/journal-editor/canvas.ts'
import { alignElements, setFlowGap, snapDrag, type Box } from '../src/features/journal-editor/alignment.ts'

function shapes() {
  let page = newCanvas()
  const boxes: Record<string, Box> = {}
  const ids: string[] = []
  for (const box of [{x:10,y:50,width:100,height:60}, {x:160,y:200,width:120,height:80}, {x:400,y:350,width:80,height:40}]) {
    page = addElement(page, 'shape', null)
    const id = page.elements.at(-1)!.id
    ids.push(id); boxes[id] = box
    page = updatePlacement(page, id, box)
  }
  return { page, ids, boxes }
}

test('alignment uses measured component dimensions and supports parent-relative edges', () => {
  const {page, ids, boxes} = shapes()
  const original = structuredClone(page)
  const centered = alignElements(page, ids, boxes, 'center')
  for (const id of ids) assert.equal(centered.desktop.placements[id].x + boxes[id].width / 2, 245)
  const right = alignElements(page, ids, boxes, 'right', {x:0,y:0,width:900,height:800})
  for (const id of ids) assert.equal(right.desktop.placements[id].x + boxes[id].width, 900)
  const top = alignElements(page, ids, boxes, 'top')
  for (const id of ids) assert.equal(top.desktop.placements[id].y, 50)
  assert.deepEqual(page, original)
})

test('distribution creates equal edge-to-edge gaps for unequal component sizes', () => {
  const {page, ids, boxes} = shapes()
  const horizontal = alignElements(page, ids, boxes, 'horizontal-gaps').desktop.placements
  assert.equal(horizontal[ids[1]].x - horizontal[ids[0]].x - boxes[ids[0]].width, 85)
  assert.equal(horizontal[ids[2]].x - horizontal[ids[1]].x - boxes[ids[1]].width, 85)
  assert.equal(horizontal[ids[0]].x, 10)
  assert.equal(horizontal[ids[2]].x, 400)
  const vertical = alignElements(page, ids, boxes, 'vertical-gaps').desktop.placements
  assert.equal(vertical[ids[1]].y - vertical[ids[0]].y - boxes[ids[0]].height, 80)
  assert.equal(vertical[ids[2]].y - vertical[ids[1]].y - boxes[ids[1]].height, 80)
  assert.throws(() => alignElements(page, ids.slice(0,2), boxes, 'horizontal-gaps'), /three/)
  const overlapping = Object.fromEntries(ids.map(id => [id, {...boxes[id],x:0}]))
  assert.throws(() => alignElements(page, ids, overlapping, 'horizontal-gaps'), /farther apart/)
})

test('flowing text aligns horizontally without fixed heights or overlapping vertical alignment', () => {
  let page = newCanvas()
  const first = page.elements[0].id
  page = addElement(page, 'text', null)
  const second = page.elements.at(-1)!.id
  const boxes = {[first]:{x:24,y:24,width:820,height:430}, [second]:{x:60,y:478,width:600,height:100}}
  const aligned = alignElements(page, [first,second], boxes, 'left')
  assert.equal(aligned.desktop.placements[second].x, 24)
  assert.equal(aligned.desktop.placements[first].height, 100)
  assert.equal(aligned.desktop.placements[first].flow, true)
  assert.throws(() => alignElements(page, [first,second], boxes, 'top'), /flow/)
  const spaced = setFlowGap(page, [first,second], 32)
  assert.equal(spaced.desktop.placements[first].y, 32)
  assert.equal(spaced.desktop.placements[second].y, 32)
})

test('alignment rejects mixed parents and uses local coordinates for frame children', () => {
  const fixture = shapes()
  const {ids, boxes} = fixture
  let page = fixture.page
  page = addElement(page, 'frame', null)
  const frame = page.elements.at(-1)!.id
  page = updatePlacement(page, ids[0], {parent_id:frame})
  assert.throws(() => alignElements(page, ids, boxes, 'left'), /same page or frame/)
  const aligned = alignElements(page, [ids[0]], boxes, 'center', {x:0,y:0,width:400,height:300})
  assert.equal(aligned.desktop.placements[ids[0]].x, 150)
  assert.equal(aligned.desktop.placements[ids[0]].parent_id, frame)
})

test('drag snapping prefers nearby peer anchors and keeps flow gaps independent of peer tops', () => {
  const {page, ids} = shapes()
  const p = page.desktop.placements[ids[0]]
  const box = {x:0,y:0,width:100,height:60}, peers = [{x:200,y:50,width:100,height:80}]
  const snapped = snapDrag({x:102,y:51}, p, box, peers, 16, {x:6,y:6})
  assert.equal(snapped.x, 100)
  assert.equal(snapped.y, 50)
  assert.ok(snapped.guides.some(g => g.axis === 'x' && g.position === 200))
  const flow = snapDrag({x:102,y:51}, {...p,flow:true}, box, peers, 16, {x:6,y:6})
  assert.equal(flow.y, 48)
  assert.equal(flow.guides.some(g => g.axis === 'y'), false)
  const grid = snapDrag({x:25,y:11}, p, box, [], 16, {x:6,y:6})
  assert.equal(grid.x, 32)
  assert.equal(grid.y, 16)
})
