# Code organization

Owner-only GitHub authentication and draft HTTP APIs are now available locally;
see [Journal authentication](JOURNAL_AUTH.md). The unlinked `/frontend` editor uses
these APIs. Production API deployment and public content cutover remain pending.

## Workspace boundaries

- `apps/web`: React/Vite frontend, managed by the root pnpm workspace.
- `apps/api`: independent Python/FastAPI project, managed by uv.
- No shared package is needed until both apps have a real shared contract.
- The API has local health, owner authentication and draft routers under `/api`.
  It is not publicly deployed; public entries still load from Markdown.

## Frontend

```text
apps/web/src/
  app/
    App.tsx                  Page selection/composition
    navigation.ts            Page names/types
    styles/
      global.css             Global resets and typography
      layout.css             Existing layout/page styles; cascade preserved
      tokens.css             Shared light/dark color tokens
  components/
    layout/
      SiteLayout.tsx         Sidebar, mobile menu, header/footer
      Sidebar.tsx
    LocalTime.tsx
  hooks/
    useTheme.ts
  features/
    home/
    work/
    experiences/             Page, reusable experience item, data and types
    entries/                 Page, tree UI, pure tree builder, Vite loader, types
    photos/                  Page, photo lightbox and data
  content/                   Published Markdown entries
  assets/                    Bundled frontend assets
```

Keep feature-specific components, data, and types together. Use `components/` for
truly shared UI, not a catch-all. `work` reuses the experience model and component
from `experiences`; avoid duplicate versions just to enforce artificial isolation.

`entries/loadEntries.ts` handles Vite-specific content discovery, while
`buildFileTree.ts` is independent of Vite and unit tested. Later, API-backed
loading can replace the loader without changing the tree UI. The public loader remains independent of the authenticated draft APIs.

Existing CSS rules stay in their original relative order to avoid accidentally
changing mobile styling during an organizational refactor. Shared theme values
are extracted to `tokens.css`; split new feature styles alongside their feature
as styling work is undertaken.

## Backend

```text
apps/api/
  app/
    main.py                  Application factory and app instance
    routers/
      health.py
      auth.py                Owner login, session and logout
      drafts.py              Authorized draft reads and writes
    auth.py                  GitHub identity, sessions and request authorization
    storage/                 SQLite primitives and operator commands
  tests/
  pyproject.toml
  uv.lock
  .python-version
  Dockerfile
```

The local journal storage foundation is documented in [Journal storage](JOURNAL_STORAGE.md).
It stores versioned rich-text/layout JSON in SQLite and references future private
S3 assets. Owner-only HTTP APIs and the `/frontend` editor now use this storage
layer. Uploads and import remain pending; existing public content stays static.

Add routers for actual resources as they are implemented. Introduce service and
storage modules when there is real behavior to separate; do not create empty
abstraction layers. Admin authentication must precede any editable-content API.
There are no upload endpoints, Spotify tokens or CORS wildcards. API docs are
disabled unless explicitly enabled for local development.

## Delivery

The root `Dockerfile` builds the frontend from the root pnpm lockfile and copies
only `apps/web/dist/` into the runtime image. The optional `api` Compose profile
builds the backend for local development. Production release bundles and SSM
continue to deploy **only the frontend**. Shell scripts live in
`scripts/deployment/`, their integration/control-flow tests in `tests/deployment/`.
