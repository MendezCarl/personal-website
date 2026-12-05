#!/usr/bin/env bash
# Create actual containers from production Compose definitions with disposable
# volumes and no network/AWS calls. Detect mount parsing/merging errors early.
set -euo pipefail
export API_IMAGE="${API_IMAGE:-personal-website-api:local}"
export WEBSITE_IMAGE="${WEBSITE_IMAGE:-personal-website:production-test}"
export DOMAIN_NAME=example.com JOURNAL_GITHUB_CLIENT_ID=testClient
export JOURNAL_OWNER_GITHUB_ID=196239342 JOURNAL_SECRET_PARAMETER=/website/test
export JOURNAL_BACKUP_BUCKET=test-backups
project="journal-compose-check-$$"
work=$(mktemp -d)
compose() { docker compose --project-name "$project" --project-directory "$PWD" \
  -f compose.yaml -f compose.production.yaml -f compose.proxy.yaml -f "$work/override.yaml" --profile api "$@"; }
cleanup() { compose down --volumes --remove-orphans >/dev/null 2>&1 || true; rm -rf "$work"; }
trap cleanup EXIT
printf ':8080 {\n respond "ok"\n}\n' > "$work/Caddyfile"
cat > "$work/override.yaml" <<YAML
services:
  journal-prepare:
    network_mode: none
    volumes:
      - test_data:/var/lib/personal-website
  journal-backups:
    network_mode: none
    volumes:
      - test_data:/var/lib/personal-website
  proxy:
    volumes:
      - $work/Caddyfile:/etc/caddy/Caddyfile:ro
      - test_proxy_data:/data
      - test_proxy_config:/config
volumes:
  test_data: {}
  test_proxy_data: {}
  test_proxy_config: {}
YAML
compose config --format json | python3 -c '
import json, sys
services = json.load(sys.stdin)["services"]
for name in ("journal-prepare", "journal-backups", "proxy"):
    assert all(path.startswith("/") for path in services[name]["tmpfs"]), name
'
compose run --rm --no-deps journal-prepare python -c 'import os; assert os.getuid()==65534; open("/tmp/mount-check", "w").close(); open("/var/lib/personal-website/mount-check", "w").close(); open("/run/journal-secrets/mount-check", "w").close()'
compose run --rm --no-deps journal-backups python -c 'import os; assert os.path.isfile("/var/lib/personal-website/mount-check"); assert not os.path.isfile("/run/journal-secrets/mount-check"); open("/tmp/mount-check", "w").close()'
compose run --rm --no-deps proxy version
echo 'Production Compose container creation and volume isolation passed.'
