# Production journal deployment

## Runtime and activation

The production bundle contains prebuilt ARM64 web/API images. All application
services run in Docker: the static website, the TLS Caddy proxy, FastAPI, the
one-shot preparation job and the hourly backup worker. Docker, SSM and the OS
remain host infrastructure; no Python application or backup scheduler runs on
the host. Existing Markdown/photos remain the public source. Publishing, image
uploads and existing-entry import are not enabled by this deployment.

`compose.yaml` remains usable for local development. Releases add
`compose.proxy.yaml`; enabling the journal also adds `compose.production.yaml`.
The API binds only to host loopback, and is reached publicly through the HTTPS
proxy. HTTP redirects to HTTPS. No new inbound security-group ports are needed.
The unlinked editor is `https://carlmen.dev/frontend`.

The CloudFormation parameter `JournalEnabled` defaults to false. Apply/review
infrastructure before merging the production deployment PR. Activation requires
an explicit reviewed change to true, correct OAuth credentials and successful
preparation. A deployment must not succeed merely because the static site is
healthy: the new API and backup worker must be healthy and the anonymous editor
API must deny access with 401.

## Parameter Store

Create `/personal-website/production/github-client-secret` in us-east-2 as a
Standard **SecureString**, encrypted with the default `alias/aws/ssm` key. Enter
the OAuth app client secret directly in AWS. CloudFormation receives only the
parameter name, never its value; SecureString creation is intentionally outside
the template. Do not paste the secret into chat, CI, commits, images or logs.

Nonsecret CloudFormation settings are `JournalGitHubClientId`,
`JournalOwnerGitHubId`, `JournalSecretParameter`, `DomainName` and
`JournalEnabled`. The production GitHub app callback must be
`https://carlmen.dev/api/auth/github/callback`. Keep local and production apps
separate, or explicitly configure both exact callbacks when sharing an app.

Only the `journal-prepare` job reads the secret. It uses host networking to obtain
EC2 role credentials through IMDSv2 with the existing hop limit of one. It opens
no listening sockets. The API stays on the Docker bridge, has metadata discovery
disabled, and gets no AWS environment credentials. Backup workers use host
networking for scoped S3 access and do not mount the secret volume.

The preparation job writes a mode-0400 runtime file into a private Docker volume.
The API mounts that volume read-only and reads `GITHUB_CLIENT_SECRET_FILE` on
startup. Docker inspect contains the filename, not the secret value. The volume
is on the existing encrypted root disk and survives reboots. Parameter Store is
the source of truth; preparation reloads it on deployment. The instance role has
an explicit deny for other parameter reads, overriding the broad permissions in
the SSM agent managed policy. GitHub Actions uses OIDC and has no copy of the
runtime secret.

## Persistence and backups

SQLite and sidecars are bind-mounted from `/var/lib/personal-website/journal`,
owned by UID/GID 65534 with directory mode 0700. The directory is outside releases
and is never removed by release cleanup. Container recreation does not erase it.

Before migrating an existing database, deployment stops the API and backup
worker, makes an online SQLite snapshot, validates integrity/schema ancestry,
uploads it to S3 and checks a downloaded copy's SHA-256. Migration runs once in
the preparation container. A current-head backup is then uploaded, downloaded
by exact S3 version and restored/verified locally before editing is enabled.
Failed migration/preparation prevents cutover. Rollback never downgrades SQLite
or replaces it with an older snapshot; migrations must remain additive and
compatible with the previous application.

The dedicated private backup bucket has encryption, all public-access blocks,
disabled ACLs, versioning, HTTPS-only access and retention on stack deletion.
The instance role can put/get snapshots, not delete them. Lifecycle retention is:

| Prefix | Retention |
| --- | --- |
| `hourly/` | 2 days |
| `daily/` | 30 days; one conditional creation per UTC date |
| `monthly/` | 366 days; one conditional creation per UTC month |
| `predeploy/` | 30 days |

Normal backups run hourly in `journal-backups`. Each verifies a downloaded
snapshot and exercises the restore primitive. Failures log a generic error and
retry in five minutes without advancing `backup-status.json`. Docker health
reports unhealthy if the last verified success is more than two hours old.
This is a machine-readable health alert; no email/SMS notification service is
configured. Check failures with Docker/SSM. Under healthy operation the initial
recovery target is one hour of data loss; a full incident recovery still requires
an operator and matching application tooling.

To restore, stop API/backups, download the intended snapshot version into a new
private directory, verify its hash, and run `python -m app.storage restore` in the
matching API image with network disabled and explicit bind mounts. This restores
to a new path and clears sessions/pending logins. Verify content before changing
the configured bind mount to that directory. Preserve the previous database and
its WAL/SHM files together. Never copy only a live SQLite main file or overwrite
the active database. Restore/import scripts must not write repository content.

## TLS migration, capacity and rollback

The first proxy-container deployment copies the host Caddy certificate state
from `/var/lib/caddy/.local/share/caddy` into the private persistent container
storage under `/var/lib/personal-website/caddy`. It preserves the original copy
and host configuration. The container runs as UID/GID 65534 on internal
8080/8443, mapped to public 80/443; no privileged bind capability is required.
Configuration validation runs in Docker before stopping host Caddy. The host
service is disabled only after the Docker proxy passes health/HTTPS checks.

The host TLS service is restored if initial cutover fails. On later releases,
rollback restarts the previous proxy/API/backup images with their retained
configuration. The single-container replacement can cause a brief interruption;
this is not zero-downtime deployment. TLS certificates remain outside releases.
Proxy error logs strip request objects, and API access logs are disabled, to keep
OAuth codes, state and cookies out of logs.

No instance, disk, Elastic IP or network replacement is part of this change.
The `UbuntuAmi` parameter points to a Standard String at
`/personal-website/production/pinned-ubuntu-ami`, containing the running
instance's existing ImageId. Keep the original launch-template/instance
references unchanged so neither resource is updated. Do not resolve the public
latest-Ubuntu parameter during routine application updates. Changing the pinned
AMI requires separate instance-migration approval. Reject any change set that
touches the instance, launch template, disk, IP, or networking. Earlier change
sets that attempted version-reference pinning must not be executed.

`WebsiteInstanceType` controls the existing instance directly, independently of
its launch-template version. The nano's live deployment failed the 192 MiB
available-memory admission check. The recommended next capacity is t4g.micro
(1 GiB RAM), subject to explicit cost/downtime approval. Changing this property
requires a stop/start. Reject `Replacement: True`; when CloudFormation reports
`Conditional`, inspect every dependency and enforce a stack policy denying
`Update:Replace` and `Update:Delete` for the instance and Elastic IP. Resolve the
dependent deployment-role/IP references against the unchanged instance ID and
verify they introduce no permission or allocation change. Retain and verify the
existing instance ID, EBS volume and Elastic IP. Do not lower the
admission threshold merely to force deployment.

The API and operations workers each have a 96 MiB memory limit and 128 MiB total
memory/swap limit; the proxy has a 48 MiB memory limit. Deployment requires at
least 192 MiB available memory after stopping old workers and 768 MiB disk after
loading images. These are admission checks, not a capacity guarantee. Measure
live memory and CPU after activation. Retain three web/API releases to constrain
the nano's disk usage. Upload processing needs a fresh capacity assessment.

## Verification

Run the normal API/frontend checks and audits, plus:

```bash
API_IMAGE=personal-website-api:production-test bash tests/deployment/test-journal-runtime.sh
API_IMAGE=personal-website-api:production-test bash tests/deployment/test-api-storage.sh
bash tests/deployment/test-deploy-container.sh
```

The runtime test uses real read-only/non-root Docker containers with disposable
volumes and simulated AWS responses. It tests preparation, secret-file auth,
resource limits and anonymous denial without personal credentials. Unit tests
cover encryption/type checks, snapshot round trips, corrupt download rejection,
versioning requirements and stale backup health. Live SSM/S3 access, TLS cutover,
owner login and saving across a container restart must be checked in production;
local simulations are not evidence that those live checks passed.
