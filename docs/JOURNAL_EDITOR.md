# Local desktop journal editor

## Authenticated editor

The unlinked `/frontend` route now supports owner-only GitHub login and persistent
draft saves. See [setup, security and limitations](JOURNAL_AUTH.md). The API is
not deployed in production. The development preview below remains memory-only.

## Status and opening the editor

This development-only editor is a browser prototype with no authentication,
HTTP editing APIs, database connection, uploads, autosave, or publishing button.
Changes and snapshots live only in React memory and disappear on refresh. Do not
use it to store the only copy of a draft. Existing public entries and production
infrastructure remain unchanged.

Use Node.js 24 and pnpm 11.6.0 from a fresh branch based on current main:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Visit `http://localhost:5173/__journal-preview` (or the port Vite prints).
`import.meta.env.DEV` gates a dynamic import; Vite excludes this preview entry point
from production. The authenticated editor and Tiptap are now a lazy production chunk. This gate does not replace admin authentication.
Desktop is the current scope. Mobile arrangements and controls are deferred.

## Editing

The editor retains the existing site shell, typography, rectangular controls,
dotted links, theme tokens, header and footer. New text blocks start with exactly
“Type here”. Select a block to show the in-house Tiptap toolbar above the canvas.
The expanded toolbar contains Page, insertion, Selection, Layers, Folders and
Snapshot actions, plus Align, Grid and Snap controls. The right-hand details panel shows only the active tool or
selected element, with paired geometry fields and expandable layer actions.
Text formatting stays above the canvas, and read preview hides the tools/details.

Tiptap's MIT open-source editor handles rich text inside each block; no paid
editor service or hosted CMS is involved.

- Type `/` at the start of a paragraph or after whitespace to open the block menu.
  `/text`, `/frame` or `/add frame`, and `/shape` filter the available insertions.
  Use Up/Down and Enter, or click an option; Escape leaves the text untouched.
  Commands are ignored inside code blocks, inline code and links. Insertions stay
  in the source block's parent and reading order. A command-only block is replaced;
  surrounding writing is retained. Slash-inserted shapes start in flow so they
  do not cover text. Failed insertions keep the original text. `/text` focuses
  the new block with “Type here” selected for replacement.
- Add text blocks, frames and decorative rectangles/ellipses. When a frame is
  selected, new elements are added inside it; otherwise they share the selected
  element's parent. Select page to add at the root.
- Text wraps within its block, grows vertically and pushes following flow items
  down. Text cannot be individually rotated or removed from flow. Code wraps too.
- Frames have their own background and relative child coordinates. Moving or
  rotating a frame moves its contents. Resizing changes its boundaries without
  scaling child dimensions. Flow frames expand vertically for their text.
- Grid toggles a visual overlay in the editor only; grid spacing (8/16/24/32)
  lives in the Align tool. Snap uses that grid plus nearby sibling/parent edges
  and centers, displaying guides while dragging. Hold Alt to bypass it; arrow
  keys retain precise one-unit movement. Flow items snap their gap to the grid
  without treating that gap as an absolute y coordinate.
- The Align tool lets you choose multiple components inside the same parent.
  Align their left/center/right to the selection bounds or containing page/frame;
  top/middle/bottom alignment is for absolute elements. Three or more absolute
  components can have equal vertical gaps; horizontal distribution supports flow
  too. Distribution keeps outer bounds and rejects overlapping geometry that
  cannot yield nonnegative gaps. Apply flow gap gives selected flowing sections
  consistent vertical spacing without fixing text heights or overlapping them.
  Alignment uses document widths and rendered heights, in the parent's unrotated
  coordinate system; rotated visuals can extend outside their layout boxes.
- Shapes are absolute decorations by default and can overlap. Non-text elements
  can opt into or out of flow. Overflow is allowed by default; frame clipping
  hides content outside the frame's resolved boundaries. Rotated decorations and
  absolute frames can intentionally overlap other content.
- Drag an element's handle, use its arrow keys (Shift for 10 units), or enter
  position/size values in the design panel. In flow, y means gap before and height
  means minimum height; absolute decorations use top/left and explicit height.
- Parent-frame controls reject cycles, non-frame parents and more than four
  ancestors. Reparenting retains numeric coordinates in the new parent's space.
- Layer numbers control visual stacking within a parent. Earlier/later controls
  reorder siblings and keep frame subtrees together so accessible DOM order
  matches reading order independently of layers. Child layers are local to frames.

The page scales horizontal canvas units to the workspace width. Vertical values
are CSS pixels so text retains the site's readable size. Parent rotations are
included in pointer movement. There are no resize handles, layout undo/redo, photo/sticker placement, or asset uploads yet.

## Entry organization and snapshots

Title and a dotted-underlined Location button sit above the canvas. Click Location
for a modal folder picker with the current destination, a nested folder list,
and New location. New locations are created inside the selected folder and become
the selected destination. Use this location applies the folder tree and entry
location together; Cancel, Escape, or a backdrop click discards pending changes.
Duplicate sibling names and invalid depth are rejected. The native modal traps
focus and restores it to the trigger when closed. The folder tree starts from
existing Markdown directory names as a local demonstration; it does not import
entries or persist folders. Create nested locations in the picker, or move a folder with the parent selector
in the Folders tool. Cycles, missing parents, duplicate
sibling names and ancestry deeper than 16 folders are rejected.

The generated entry slug is independent of title and location. The Snapshot tool
serializes title, slug, local folders, location, design, rich text and canvas
placements together; Reopen snapshot restores them. This is an in-tab memory
check, not Save draft or Publish. Real entry/folder IDs will come from SQLite
through authenticated APIs in a later change.

## Contract and conversion

The desktop preview emits version-2 document JSON. A shared v2 fixture exercises
frontend validation and backend persistence/publication; the v1 fixture remains
unchanged. The backend accepts both versions and has an explicit `convert_to_v2`
copy conversion. Conversion preserves content, IDs, styles and legacy mobile
placements, turns desktop text into flow blocks, removes individual text rotation
and converts absolute text y positions into nonnegative gaps in reading order.
It does not promise pixel-identical v1 layout. Stored immutable revisions are
never rewritten. The preview cannot import arbitrary backend documents yet.

`richText.ts` adapts the supported Tiptap subset, including headings, marks,
lists, quotes, code, dividers and validated HTTP(S) links. Unsupported formatting
fails snapshot conversion rather than silently losing data. The React read
renderer does not inject HTML. Client checks are usability checks; the backend
validates full documents and asset references independently.

## Verification

```bash
pnpm lint
pnpm test
pnpm build
pnpm audit --audit-level high
cd apps/api
uv run --locked --no-build ruff check .
uv run --locked --no-build ruff format --check .
uv run --locked --no-build pytest
uv run --locked --no-build pip-audit --progress-spinner off
```

Tests cover rich-text schema serialization, nested frame snapshots, geometry,
parent cycles/depth, sibling order, local folder validation, v1 conversion,
migration from populated v1 storage, draft/public location isolation and v2
storage publication. Browser checks should cover text growth, nested editing,
frame movement/rotation/resizing, location modal selection/creation/cancellation, duplicate names, keyboard focus,
folder invalid moves, snapshot reopen,
read preview, and console errors at a desktop viewport.

## Remaining delivery

Owner authentication and draft loading/saving/conflict handling are implemented
in the separate `/frontend` workflow. Next implement explicit Publish, asset
validation and S3 uploads, content import, and a verified public renderer/API cutover. Publishing
updates a database revision pointer; it must not require repository commits.
Production API capacity, persistent storage, off-host backups and deployment
need separate review and approval. Mobile remains deferred.
