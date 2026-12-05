# Local journal editor preview

## Status

This is a browser-only prototype on top of the journal storage foundation. It
adds Tiptap rich-text editing, our own toolbar/design controls, and an in-house
React read renderer. It has no database connection, authentication, uploads,
autosave, network writes, or publishing. The public website remains unchanged.
Snapshots live only in React memory as serialized journal JSON and disappear on
refresh or tab closure. Do not use the preview to store the only copy of a draft.

The Tiptap PR targets `codex/journal-storage` while that storage PR is unmerged.
Review it as a separate change; merge the storage PR first and then retarget the
editor PR to `main` before considering its merge. Do not merge the child into the
parent accidentally or treat approval of one PR as approval of both.

## Open the preview

From the repository root, use the pinned Node/pnpm versions:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

Visit `http://localhost:5173/__journal-preview` (or the port Vite prints).
The preview entry point is gated by `import.meta.env.DEV` and loaded dynamically.
Vite removes the preview and Tiptap code from production builds. This gate is a
build-time scope control, not admin authentication. No privileged API is exposed.
The container smoke test checks that preview markers are absent from the served
production entry bundle. The public app does not link to the preview.

## Included

- Tiptap's MIT open-source packages only: core, React bindings, ProseMirror bundle,
  and StarterKit. No Tiptap cloud, account, Pro extension, or service subscription.
- An in-house toolbar for headings 1–6, bold/italic/strike, inline code, lists,
  quotes, plain code blocks, dividers, HTTP(S) links, and text undo/redo.
- The existing site shell (sidebar, name/time header, footer and theme toggle),
  site typography, dotted links, rectangular controls and shared light/dark tokens.
  The default entry appearance follows the site; custom colors and fonts remain
  opt-in design controls.
- Paper/accent color and serif/sans/mono presets, plus wide/phone reading widths.
  These are responsive text previews, not the final free-positioned canvas.
- An in-house read renderer that creates React elements and treats text as text.
  It does not inject editor-generated HTML. Links are validated and rendered with
  `noopener noreferrer` when opening a new tab.
- A serialized in-tab snapshot/reopen workflow preserving text and design together.
  Each snapshot uses a version-1 journal envelope with stable element ID, separate
  desktop/mobile placements and explicit reading order.

## Storage adapter and limits

`apps/web/src/features/journal-editor/richText.ts` maps heading `attrs.level` and
link `attrs.href` into our canonical fields. On reopening it rebuilds editor JSON,
removes backend null/default fields, and validates links and supported nesting.
An empty root becomes an editable empty paragraph. Presentation-only link
attributes are controlled by our renderer rather than persisted as content.

StarterKit's underline and trailing-node extension are disabled; hard breaks do
not retain marks. Unsupported nodes/marks/attributes fail snapshot conversion
instead of silently losing their meaning. Numbered lists currently start at 1;
custom numbering and code-language labels require a later contract extension.
Unsupported pasted formatting may be normalized by Tiptap's schema before the
adapter sees it. Keep that expected paste behavior distinct from snapshot loss.

The text-block adapter bounds nesting, node count, text length and snapshot size.
The backend still performs its own whole-document validation; client validation
is not an authorization or security boundary. Full arbitrary journal imports are
not implemented, and the preview is not an editor for all possible backend data.

## Verification

```bash
pnpm lint
pnpm test
pnpm build
pnpm audit --audit-level high
```

Node tests exercise the actual Tiptap/ProseMirror schema without a DOM, all
supported nodes/marks, snapshot JSON serialization, unsafe links, limits, and
rejection of unsupported data. `tests/contracts/journal-editor-v1.json` is shared
with an API test that validates it, stores it in SQLite, publishes it and reads it
back. API Ruff/pytest checks remain required too.

Manual browser verification covers typing, toolbar formatting, snapshot/reopen
of text and design, read preview, unsafe-link errors, and a 390px mobile viewport
without horizontal overflow. Design choices with very low contrast remain
possible; accessible contrast controls belong to the final design panel.

## Next steps

Authentication must precede editable HTTP APIs. Add the protected draft workflow,
then connect the editor with loading/error/conflict handling and explicit saves.
Build free-positioned elements, image/sticker uploads, resizing/rotation, reading
order controls, separate mobile arrangements, layout undo/redo, and the public
journal renderer as focused changes. Publishing, import of existing Markdown,
production storage/S3/backup automation, and deployment remain incomplete.
