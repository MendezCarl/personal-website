# Personal website

React/TypeScript portfolio with a FastAPI backend scaffold. The public site is
still static; the API currently provides only a local health endpoint.

## Documentation

- [Architecture](docs/ARCHITECTURE.md): workspace structure and feature boundaries.
- [Dependency security](docs/DEPENDENCIES.md): pnpm/uv policies, audits, and updates.
- [Owner login and draft saves](docs/JOURNAL_AUTH.md): GitHub setup, sessions and persistence.
- [Journal editor preview](docs/JOURNAL_EDITOR.md): local Tiptap editing and design controls.
- [Journal storage](docs/JOURNAL_STORAGE.md): local SQLite foundation and editor data model.
- [Entries guide](docs/ENTRIES.md): add and organize Markdown entries.
- [Production journal](docs/PRODUCTION_JOURNAL.md): Docker runtime, secrets, backups and activation.
- [AWS deployment](docs/DEPLOY.md): EC2, HTTPS, CI, and recovery.
- [Docker guide](docs/DOCKER.md): local containers and production release bundles.

## Local development

Use Node.js 24, pnpm **11.6.0**, and uv **0.11.21** (the versions used in CI).
Python is pinned in `apps/api/.python-version`; install that interpreter before
syncing. CI uses `setup-python` so it does not depend on uv's download catalog.
Install uv using its [official instructions](https://docs.astral.sh/uv/getting-started/installation/).
If needed, bootstrap pnpm with `npm install --global pnpm@11.6.0 --ignore-scripts`.

From the repository root:

```bash
pnpm install --frozen-lockfile
pnpm dev
```

In another terminal, start the optional API:

```bash
cd apps/api
uv sync --locked --no-build
uv run --locked --no-build uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

API health: `http://localhost:8000/api/health`. Set `JOURNAL_API_DOCS=1` for local
API docs. The unlinked `/frontend` editor calls authenticated draft APIs when
configured; see [owner login](docs/JOURNAL_AUTH.md). The journal storage layer has
explicit migrations and local backup/restore commands; see the journal storage
guide. It now supports owner-only draft HTTP endpoints; the API is not deployed in production.

## Checks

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

`pnpm preview` serves the production frontend locally. Vite writes its output to
`apps/web/dist/`; preview is not the production server.

## Project layout

```text
apps/
  web/                 React + Vite; feature-oriented src/
  api/                 FastAPI app, routers, tests, pyproject.toml and uv.lock
scripts/deployment/    Image packaging and EC2 deployment helpers
tests/deployment/      Container smoke tests and mocked rollback tests
docker/               Frontend web-server configuration
infrastructure/       CloudFormation template
docs/                 Developer and deployment guides
.github/              CI workflows and dependency-update configuration
```

Frontend dependencies use the root pnpm workspace and `pnpm-lock.yaml`. Python
dependencies use `apps/api/uv.lock`; the two ecosystems do not share a lockfile.
Site entries remain Markdown under `apps/web/src/content/` and photos remain in
`apps/web/public/photos/` until database-backed editing is implemented.

## Public repository safety

Everything committed here, including `docs/`, is public. Never commit credentials,
tokens, private keys, sensitive session output, or private operational notes.
Look up current AWS resource IDs through CloudFormation outputs. Dependency
lockfiles and audits improve controls but do not guarantee packages are safe.
