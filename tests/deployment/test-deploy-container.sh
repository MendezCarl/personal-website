#!/usr/bin/env bash
# Exercise host cutover/rollback in a disposable Ubuntu container. Docker, Caddy,
# curl and systemctl are mocked INSIDE it; no host socket or AWS access is used.
set -euo pipefail
docker run --rm --interactive --entrypoint bash \
  --volume "$PWD/scripts/deployment/deploy-container.sh:/test/deploy-container.sh:ro" \
  ubuntu:24.04 -s <<'TEST'
set -euo pipefail
mkdir -p /mock-bin /fixture /etc/caddy
export PATH="/mock-bin:$PATH" DOMAIN_NAME=example.com
: > /fixture/image.tar
: > /fixture/api-image.tar
printf 'services: {}\n' > /fixture/compose.production.yaml
printf 'services: {}\n' > /fixture/compose.yaml
cat > /mock-bin/docker <<'MOCK'
#!/bin/bash
set -eu
printf '%s\n' "$*" >> /tmp/docker-calls
case "$*" in
  'image inspect '*) echo arm64 ;;
  'run '*validate*) exit "${FAIL_CADDY:-0}" ;;
  *'compose '*' run '*) if [ "${FAIL_PREPARE:-0}" = 1 ]; then exit 1; fi ;;
  *'compose '*' up '*)
    if [[ "$*" == *'/releases/2-1/'* ]] && [ "${FAIL_NEW:-0}" = 1 ]; then exit 1; fi ;;
esac
MOCK
cat > /mock-bin/caddy <<'MOCK'
#!/bin/bash
exit "${FAIL_CADDY:-0}"
MOCK
cat > /mock-bin/systemctl <<'MOCK'
#!/bin/bash
exit 0
MOCK
cat > /mock-bin/curl <<'MOCK'
#!/bin/bash
if [[ "$*" == *write-out* ]]; then printf 401; elif [ "${FAIL_PROXY:-0}" = 1 ]; then printf 'unexpected response'; else printf ok; fi
MOCK
chmod +x /mock-bin/*
reset_fixture() {
  rm -rf /opt/personal-website
  rm -f /etc/caddy/Caddyfile.pre-docker /tmp/docker-calls
  printf 'original static config\n' > /etc/caddy/Caddyfile
  export FAIL_NEW=0 FAIL_CADDY=0 FAIL_PROXY=0 FAIL_PREPARE=0 JOURNAL_ENABLED=false
}
previous_release() {
  mkdir -p /opt/personal-website/releases/1-1
  cp /fixture/compose.yaml /opt/personal-website/releases/1-1/compose.yaml
  printf 'WEBSITE_IMAGE=personal-website:1-1\n' > /opt/personal-website/releases/1-1/.env
  ln -s /opt/personal-website/releases/1-1 /opt/personal-website/current
}
expect_failure() {
  if bash /test/deploy-container.sh /fixture 2-1; then
    echo 'Expected deployment to fail' >&2
    exit 1
  fi
  grep -q '^original static config$' /etc/caddy/Caddyfile
}
reset_fixture
bash /test/deploy-container.sh /fixture 2-1
test "$(readlink /opt/personal-website/current)" = /opt/personal-website/releases/2-1
grep -q 'reverse_proxy 127.0.0.1:8080' /etc/caddy/Caddyfile
grep -q '^original static config$' /etc/caddy/Caddyfile.pre-docker

reset_fixture
previous_release
export FAIL_NEW=1
expect_failure
test "$(readlink /opt/personal-website/current)" = /opt/personal-website/releases/1-1
grep -q '/releases/1-1/compose.yaml up' /tmp/docker-calls

reset_fixture
export FAIL_NEW=1
expect_failure
grep -q 'compose.yaml down' /tmp/docker-calls
test ! -e /opt/personal-website/current

reset_fixture
previous_release
export FAIL_CADDY=1
expect_failure
test "$(readlink /opt/personal-website/current)" = /opt/personal-website/releases/1-1
grep -q '/releases/1-1/compose.yaml up' /tmp/docker-calls

reset_fixture
previous_release
export FAIL_PROXY=1
expect_failure
test "$(readlink /opt/personal-website/current)" = /opt/personal-website/releases/1-1

reset_fixture
printf 'services: {}\n' > /fixture/compose.proxy.yaml
mkdir -p /var/lib/caddy/.local/share/caddy/certificates
printf 'retained certificate fixture\n' > /var/lib/caddy/.local/share/caddy/certificates/test
export JOURNAL_ENABLED=true JOURNAL_GITHUB_CLIENT_ID=testClient JOURNAL_OWNER_GITHUB_ID=196239342 JOURNAL_SECRET_PARAMETER=/website/secret JOURNAL_BACKUP_BUCKET=private-backups
bash /test/deploy-container.sh /fixture 2-1
grep -q 'reverse_proxy api:8000' /opt/personal-website/releases/2-1/proxy.Caddyfile
grep -q 'retained certificate fixture' /var/lib/personal-website/caddy/data/caddy/certificates/test
grep -q 'up.*proxy' /tmp/docker-calls
grep -q 'run --rm --no-deps journal-prepare' /tmp/docker-calls
grep -q 'api journal-backups' /tmp/docker-calls
! grep -q GITHUB_CLIENT_SECRET /opt/personal-website/releases/2-1/.env

reset_fixture
previous_release
export JOURNAL_ENABLED=true FAIL_PREPARE=1
expect_failure
test "$(readlink /opt/personal-website/current)" = /opt/personal-website/releases/1-1

echo 'Deployment helper tests passed: initial cutover, failed startup with/without a previous release, invalid Caddy config, and failed proxy health check.'
TEST
