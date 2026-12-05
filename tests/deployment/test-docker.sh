#!/usr/bin/env bash
# Smoke-test an already-built image without touching production or AWS.
set -euo pipefail
export WEBSITE_IMAGE="${WEBSITE_IMAGE:-personal-website:local}"
export WEBSITE_PORT="${WEBSITE_PORT:-18080}"
project="personal-website-smoke-$$"
work=$(mktemp -d)
compose() { docker compose --project-name "$project" "$@"; }
cleanup() {
  compose down --remove-orphans >/dev/null 2>&1 || true
  rm -rf "$work"
}
trap cleanup EXIT
compose up --detach --no-build --pull never --wait --wait-timeout 90
base="http://127.0.0.1:$WEBSITE_PORT"
test "$(curl --fail --silent "$base/healthz")" = ok
curl --fail --silent "$base/" > "$work/index.html"
grep -q 'id="root"' "$work/index.html"
asset=$(grep -o 'src="/assets/[^"]*\.js"' "$work/index.html" | head -n 1 | cut -d '"' -f 2)
test -n "$asset"
curl --fail --silent "$base$asset" > "$work/app.js"
if grep -Eq '__journal-preview|THE JOURNAL / LOCAL PREVIEW' "$work/app.js"; then
  echo 'Development journal editor leaked into the production bundle.' >&2
  exit 1
fi
curl --fail --silent --head "$base$asset" > "$work/headers"
grep -qi 'Cache-Control: public, max-age=31536000, immutable' "$work/headers"
curl --fail --silent "$base/test-spa-route" > "$work/spa.html"
cmp "$work/index.html" "$work/spa.html"
container=$(compose ps --quiet website)
test "$(docker inspect --format '{{.Config.User}}' "$container")" = 65534:65534
test "$(docker inspect --format '{{.HostConfig.ReadonlyRootfs}}' "$container")" = true
echo 'Docker smoke tests passed: health, HTML, assets, SPA fallback, non-root and read-only filesystem.'
