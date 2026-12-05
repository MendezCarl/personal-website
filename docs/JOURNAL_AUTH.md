# Owner login and persistent drafts

Production journal deployment is prepared separately; see
[Docker runtime, Parameter Store, backups and activation](PRODUCTION_JOURNAL.md).
The historical static-only instructions below apply until that rollout is enabled.


## Status

The application now includes GitHub OAuth login and create/list/open/save draft
APIs, plus an unlinked `/frontend` browser editor. These are implemented locally;
the production API, persistent database directory, secrets, backups and reverse
proxy routing are **not deployed** by this change. Existing Markdown entries and
public photos remain the live content source. Uploads, publishing controls and
content import remain separate work.

Production static bundles now include a lazy editor chunk for `/frontend`. It
loads no private drafts without an authenticated API session. On a static-only
deployment it displays an API-unavailable message. The old `/__journal-preview`
remains development-only and memory-only. Neither URL is an access-control rule.

## GitHub application and owner configuration

Register an OAuth app at https://github.com/settings/applications/new:

- Homepage: `https://carlmen.dev`
- Exact callback: `https://carlmen.dev/api/auth/github/callback`
- Wildcard redirect matching disabled; device flow disabled.
- Keep access-token expiration enabled.

Use a separate OAuth app for local development to keep production credentials
out of local testing. Set its homepage and exact callback to your actual Vite
origin, for example `http://localhost:5173` and
`http://localhost:5173/api/auth/github/callback`. If Vite selects another port,
update both the callback and `JOURNAL_ORIGIN`; localhost and 127.0.0.1 are different
origins. The API remains at `http://127.0.0.1:8000` behind Vite's `/api` proxy.

All four settings are required together, plus an absolute database path:

| Variable | Meaning |
| --- | --- |
| `JOURNAL_ORIGIN` | Exact browser origin, HTTPS except on loopback. No trailing slash. |
| `GITHUB_CLIENT_ID` | Public OAuth application identifier. |
| `GITHUB_CLIENT_SECRET` | Server-only secret, never a `VITE_*` variable. |
| `JOURNAL_OWNER_GITHUB_ID` | Explicit numeric GitHub user ID; never inferred from the first login, username, email or repository permissions. |
| `JOURNAL_DATABASE_PATH` | Absolute path in an existing private directory, outside release directories. |

GitHub identity is checked server-side using `/user`, then compared with the
configured owner ID. All other accounts receive 403 and no session. The OAuth
request asks for no additional scopes and grants no repository access. Client IDs
are public identifiers, not authorization credentials.

For the eventual production deployment, store the secret in a protected host
configuration file or reviewed secret store. Do not put secrets in CloudFormation
templates, Compose files, Git, frontend builds, command history or chat. A sample
local environment file is at `apps/api/.env.example`; real `.env` files are ignored
and excluded from Docker contexts. Nothing reads `.env` automatically.

## Local setup

Use the pinned tools from README. From `apps/api`, create a private data directory,
copy `.env.example` to `.env`, set its permissions to 0600, and edit it locally.
Load only your own trusted configuration with `set -a; source .env; set +a`.
Run migrations explicitly before starting the API:

```bash
uv sync --locked --no-build
uv run --locked --no-build python -m app.storage migrate
uv run --locked --no-build uvicorn app.main:app --host 127.0.0.1 --port 8000 --no-access-log
```

Run `pnpm dev` from the repository root and open `/frontend` at Vite's origin.
No credentials configured means auth/editor routes return 503; there is no
password fallback or development login bypass. Partial/invalid configuration
fails startup. API documentation is disabled by default; `JOURNAL_API_DOCS=1`
enables local `/docs` and `/openapi.json`.

The optional storage Compose profile is still local-only. It does not inject
GitHub secrets or deploy the API. Production capacity, host persistence, off-host
backups, secret installation and routing require separate review before enabling
real production editing. This change does not alter EC2, disks, IAM or S3.

## Login and session security

OAuth uses random browser-bound state, S256 PKCE, an exact configured callback,
and a one-use SQLite attempt record with a ten-minute expiry. The state cookie is
HttpOnly and SameSite=Lax, and Secure on HTTPS. Login starts have a small global
rate limit; this does not replace network-level abuse protection.

After verifying the owner, the backend rotates the session and stores only a
SHA-256 hash of its random token. The HTTPS session cookie uses the `__Host-`
prefix, Secure, HttpOnly, SameSite=Lax, Path=/, and no Domain. HTTP loopback uses
separate local-only cookie names. Sessions expire after eight hours, persist
across API restarts, and can be revoked. Every editor route checks the current
configured owner ID and expiry; every cookie-authenticated mutation also requires
an exact Origin match and the session's CSRF token in `X-CSRF-Token`.

GitHub tokens are used briefly on the backend to verify identity, then discarded;
they are never stored in browser storage or used to access repositories. Our own
session remains valid until logout, expiry or operator revocation, including if
the GitHub OAuth grant is revoked meanwhile. Protect the GitHub account with a
passkey/security key and keep recovery codes safe. No separate password system is
provided. A GitHub outage blocks new login, not existing valid sessions or public
static content.

Private API responses carry `Cache-Control: no-store` and `Referrer-Policy:
no-referrer`. Request bodies are bounded before JSON parsing. Uvicorn access logs
are disabled in the API image because OAuth callback query strings contain codes
and state. Future proxy/application logs must redact these and cookies, tokens,
secrets, and draft bodies. General login auditing/alerts are not implemented yet.

To revoke **all** editor sessions and pending OAuth attempts, with the intended
database path configured:

```bash
uv run --locked --no-build python -m app.storage revoke-sessions
```

Logout revokes the current session. The CLI restore command also revokes sessions
and pending logins in the restored copy, preventing old backups from reviving
previously revoked sessions. Backups contain private drafts and transient auth
records and require the same protection as the live database.

## Draft behavior and conflicts

The editor provides New entry, Open, Save draft, Back to drafts and Log out.
Title, stable ID/slug, location, nested folders and the whole document/layout save
in one database transaction. Server validation rejects invalid documents, folder
trees and asset references. Creation uses a stable UUID so retrying an identical
successful create after a lost response does not create another entry.

Save is manual. The editor distinguishes Saving, Saved, Unsaved and Save failed.
Editing during a save leaves later changes unsaved. Save failures retain the
current browser content. Navigation warns before discarding unsaved changes, and
internal navigation waits for an in-flight save. A browser crash can still lose
unsaved edits; there is no autosave or durable browser recovery cache.

Entry versions prevent silent overwrites. A folder-tree fingerprint also rejects
stale folder changes. Conflicts return 409 and preserve the browser copy. Review
the saved draft in another tab and reconcile manually; automatic merge is not
implemented. If a session expires, sign in in another tab, then retry the save in
the original tab. Snapshots remain temporary memory copies and never claim to be
database saves. The current editor supports v2 text/frame/shape documents;
unsupported legacy documents fail to open rather than silently lose fields.

Read preview still previews current browser edits. Saved-draft/public-renderer
preview and Publish are deferred. Draft saves never change published pointers,
public content, or repository files.

## Verification

API tests cover denied non-owner/anonymous requests, state binding/expiry/replay,
cancelled/failed GitHub responses, CSRF/origin checks, secure cookies, hashed
sessions, expiry/logout, persisted drafts/sessions after app recreation, stale
entry/folder conflicts, atomic rollback, retry-safe creation, request-size limits
and draft/published isolation. Storage tests also exercise migration, backup and
restore with the additive auth migration.

Browser verification uses a disposable local database and seeded test session to
exercise create/save/reload/reopen, unsaved-change cancellation and logout. This
is not evidence of a completed live GitHub OAuth round trip. Real GitHub login
requires the registered app secret and matching callback configuration.
