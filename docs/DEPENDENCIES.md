# Dependency management and security

## Frontend: pnpm

- Node.js 24 is declared in `.node-version`; pnpm 11.6.0 is declared in the root
  `package.json` and pinned in the frontend Docker build.
- Commit the root `pnpm-lock.yaml`. Do not introduce `package-lock.json` or another
  frontend package manager's lockfile.
- CI/Docker use `pnpm install --frozen-lockfile` and fail if manifest/lockfile drift.
- `pnpm-workspace.yaml` enables strict dependency build approval. Only `esbuild`
  has explicit approval to run install scripts; optional `fsevents` scripts are
  denied. Review any new package requiring scripts before changing `allowBuilds`.
- New package versions must be at least 1,440 minutes old. This reduces immediate
  exposure to compromised new releases, but is not a safety guarantee. A verified
  urgent security fix may justify a narrowly scoped, reviewed exception.
- Exotic transitive Git/URL dependencies are blocked. Root project scripts and
  approved dependency scripts still execute code; review manifest changes.

```bash
pnpm install --frozen-lockfile
pnpm audit --audit-level high
```

To refresh compatible versions deliberately, use `pnpm update --recursive --depth
Infinity`, inspect the manifest/lockfile diff, then run lint, tests, builds, audits,
and container checks. Do not blindly approve scripts or add overrides merely to
silence an audit.

## Backend: uv

- CI and the API Docker build use uv 0.11.21. Python 3.13 is required in
  `pyproject.toml`; local/CI patch version is pinned in `.python-version`.
- Commit `apps/api/uv.lock`, which records resolved versions and artifact hashes.
- Use `uv sync --locked --no-build` and `uv run --locked --no-build ...` to check
  lockfile freshness and reject source-distribution builds. Binary wheels can
  still contain malicious runtime code; hashes are integrity, not trust.
- Runtime images install with `--no-dev --no-build --no-install-project` and do not
  include the uv binary, test tools, or audit tools in the final stage.
- Resolve against public PyPI, not credentials or private index URLs in a public
  lockfile. Never commit tokens, index passwords, `.venv/`, or `.env` secrets.

From `apps/api`:

```bash
uv add PACKAGE
uv lock --upgrade
uv sync --locked --no-build
uv run --locked --no-build pip-audit --progress-spinner off
```

`uv lock --upgrade` refreshes the entire dependency graph: use it intentionally,
review the diff, and run Ruff, pytest, and the API image health check afterward.

## Automation and limits

Dependabot checks pnpm/npm manifests, uv, GitHub Actions, and Dockerfiles weekly.
CI runs both ecosystem audits; a clean result means no **known reported** findings,
not an absence of vulnerabilities. Python auditing includes the development group;
frontend auditing fails CI for high/critical findings. Keep code review and branch
protection in place, and rebuild containers to incorporate dependency/base-image
fixes. Automated package audits do not replace container/OS vulnerability scans.
