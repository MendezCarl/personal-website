# Entries (file tree) system

The Entries page displays Markdown files discovered at build time under
`apps/web/src/content/`. No component changes are needed to add/remove entries.

## Adding or removing an entry

Create a `.md` file under that directory:

```text
apps/web/src/content/
├── travel/
│   ├── tokyo-2025.md
│   └── paris-notes.md
└── projects/
    └── personal-website.md
```

Root files become top-level entries; files in directories appear under folders.
The filename without `.md` is the display name. Delete a file to exclude it from
the next build. Entries are public website content, not developer documentation.

## Implementation

`apps/web/src/features/entries/loadEntries.ts` uses Vite's `import.meta.glob`:

```ts
const modules = import.meta.glob('../../content/**/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>
```

It normalizes paths and passes their Markdown content to the pure
`buildFileTree` function. The loader is separate so a later API integration can
replace build-time discovery without coupling the tree UI to Vite.

The existing tree behavior uses first-level folders and filenames as selection
keys. Keep filenames unique when authoring content; deeper nesting and stable IDs
are separate future changes. Markdown is currently trusted repository content;
before supporting uploads, add server-side validation and sanitize rendered HTML.

## Key files

Paths below are relative to `apps/web/`:

| File | Purpose |
|---|---|
| `src/features/entries/loadEntries.ts` | Build-time Markdown discovery |
| `src/features/entries/buildFileTree.ts` | Pure tree builder |
| `src/features/entries/types.ts` | Feature-specific data types |
| `src/features/entries/EntriesPage.tsx` | Entry selection and rendering |
| `src/features/entries/FileTree.tsx` | Recursive tree UI |
| `tests/buildFileTree.test.ts` | Tree-builder unit tests |
| `src/content/` | Published entry Markdown |

Run `pnpm test` from the repository root to check the tree builder.
