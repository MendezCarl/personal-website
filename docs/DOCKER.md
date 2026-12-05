# Docker deployment

Production journal deployment is prepared separately; see
[Docker runtime, Parameter Store, backups and activation](PRODUCTION_JOURNAL.md).
The historical static-only instructions below apply until that rollout is enabled.


Production deployment still serves the static React/Vite site only. A local-only
FastAPI service is available through the optional `api` Compose profile.
Owner login and draft APIs require explicit configuration and migrations; uploads
remain pending.

See [owner login configuration](JOURNAL_AUTH.md). The default unconfigured API
and production frontend-only delivery remain unchanged.

## Local use

Install Docker with Compose v2 and Buildx (included in Docker Desktop). From the
repository root:

```bash
docker compose up --build --detach --wait
```

Open **http://localhost:8080**. This local container deliberately uses HTTP; host
Caddy terminates HTTPS for `carlmen.dev` in production. The container's published
port is bound to `127.0.0.1`, never all host interfaces.

```bash
docker compose logs --tail 100 website
docker compose down
```

The image is built in two stages: Node.js builds Vite assets, then Caddy serves
only the resulting `apps/web/dist/`. Node, source files, and dependencies aren't in the
runtime stage. `.dockerignore` allowlists build inputs and excludes Git history,
local dependencies, docs, and common secret files. It is still your responsibility
not to embed secrets in source, public assets, or Vite frontend variables.

Compose runs the server as UID/GID 65534, with a read-only root filesystem,
limited temporary storage, dropped capabilities, and no Docker socket mount.
Only `/tmp` is writable. Docker health checks use `/healthz`; `unless-stopped`
restarts the container after host/Docker restarts (but health checks alone do not
automatically restart a process that remains running but unhealthy).

## Optional local API

```bash
docker compose --profile api up --build --detach --wait
curl --fail http://localhost:8000/api/health
docker compose --profile api down
```

The API uses uv 0.11.21 with locked, wheels-only dependencies and Python 3.13.
Its final image runs as a non-root user, without uv or development dependencies.
The Compose profile exposes it only on localhost. Vite proxies local `/api`
requests to it; authentication requires the browser origin and GitHub settings. Production SSM bundles deploy **only the website**, regardless of the profile
used on a developer's machine. Public backend routing/authentication are later work.

For persistent **local** journal storage, use the explicit migration commands
and optional `compose.storage.yaml` override in [Journal storage](JOURNAL_STORAGE.md).
The normal API profile and production bundle do not enable database storage.

## Tests

After building the local image:

```bash
docker compose build
bash tests/deployment/test-docker.sh
bash tests/deployment/test-deploy-container.sh
```

The test uses a separate Compose project on localhost port 18080, checks the health
endpoint, HTML, compiled JavaScript response, cache headers, SPA fallback, non-root
user and read-only filesystem, then removes its own containers. Override
`WEBSITE_PORT` if that port is already occupied.

The deployment-helper tests run in a disposable Ubuntu container with mocked
Docker/Caddy/system services and no host Docker socket. They exercise first
cutover and rollback on startup, configuration, or proxy-health failures. These
are control-flow tests, not proof that a live EC2 migration will succeed.

## Production image and release bundle

EC2 uses ARM64. The package script builds the runtime image specifically for
`linux/arm64` while compiling the frontend on the builder's native architecture:

```bash
export RELEASE_ID="$(date +%s)-1"
bash scripts/deployment/package-docker.sh /tmp/personal-website-release.tar.gz
WEBSITE_IMAGE="personal-website:$RELEASE_ID" bash tests/deployment/test-docker.sh
```

On x86 machines, install/configure ARM64 emulation before testing; GitHub Actions
sets up QEMU. The release bundle includes the image archive, Compose definition,
and versioned deployment helper. Images use unique numeric run/attempt tags rather
than a mutable `latest` tag. Base-image tags follow Node 24 and Caddy 2; the built
release archive, rather than rebuilding those tags on EC2, is what gets deployed.

No image registry is required: existing private S3 storage holds the bundle and
SSM downloads/verifies it before loading the image. The checksum provides transfer
integrity; authorization rests on the restricted main-branch OIDC role, not on the
checksum alone. Main-branch changes to the deployment helper run as root on EC2,
so review them with the same care as infrastructure changes.

## Deploying safely

Follow [the deployment guide](DEPLOY.md), especially its **existing static EC2
deployment** section. Update/review the CloudFormation SSM document **before**
merging the new CI workflow. No running instance has been migrated merely by
adding these repository files.

The first release installs Docker/Compose on the existing host. It starts the
container on localhost, checks health, then changes host Caddy from serving files
to proxying the container. Host TLS certificates stay in `/var/lib/caddy`. Future
releases load the new image and replace the container; they do not recreate EC2.

Deployment attempts rollback on startup or proxy-check failure. There can be a
short outage when replacing a single container; this is not blue/green deployment
or high availability. Manual rollback instructions are in the deployment guide.

Five local release images are retained; only this project's old release tags are
removed. Monitor the small root disk and Docker image/cache usage. There is no new
registry or orchestration service charge, but image bundles use more S3 storage
and transfer than static-file archives. Reassess the nano instance before adding
a backend, and plan persistent storage/backups before allowing website uploads.
