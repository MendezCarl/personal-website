#!/usr/bin/env bash
# Runs as root on EC2 via the restricted SSM document, after bundle verification.
set -euo pipefail
bundle="${1:?Expected extracted bundle directory}"
release="${2:?Expected release ID}"
[[ "$release" =~ ^[0-9]+-[0-9]+$ ]] || exit 2
domain="${DOMAIN_NAME:?Set DOMAIN_NAME to the HTTPS hostname}"
[[ "$domain" =~ ^[a-z0-9][a-z0-9.-]+[a-z0-9]$ ]] || exit 2
test "$(id -u)" = 0
test -f "$bundle/image.tar"
test -f "$bundle/compose.yaml"
root=/opt/personal-website
export WEBSITE_PORT=8080
journal="${JOURNAL_ENABLED:-false}"
[[ "$journal" = true || "$journal" = false ]] || exit 2
exec 9>/var/lock/personal-website-deploy.lock
flock -w 300 9

# First deployment upgrades the existing Ubuntu host in place. No EC2 replacement,
# new public ports or docker-group membership is required. Later runs skip apt.
if ! command -v docker >/dev/null || ! docker compose version >/dev/null 2>&1; then
  export DEBIAN_FRONTEND=noninteractive
  apt-get update
  apt-get install -y docker.io docker-compose-v2
fi
systemctl enable --now docker
install -d -m 755 "$root/releases"
target="$root/releases/$release"
test ! -e "$target"
previous=$(readlink -f "$root/current" || true)
if [ ! -f "$previous/compose.yaml" ]; then previous=""; fi
compose() {
  local directory="$1"
  shift
  local files=(--file "$directory/compose.yaml")
  if [ -f "$directory/compose.proxy.yaml" ]; then files+=(--file "$directory/compose.proxy.yaml"); fi
  if grep -q '^JOURNAL_ENABLED=true$' "$directory/.env"; then
    files+=(--file "$directory/compose.production.yaml" --profile api)
  fi
  docker compose --project-name personal-website --env-file "$directory/.env" "${files[@]}" "$@"
}
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp /etc/caddy/Caddyfile "$work/Caddyfile.previous"
if [ ! -f /etc/caddy/Caddyfile.pre-docker ]; then
  cp /etc/caddy/Caddyfile /etc/caddy/Caddyfile.pre-docker
fi

docker image load --input "$bundle/image.tar"
image="personal-website:$release"
test "$(docker image inspect "$image" --format '{{.Architecture}}')" = arm64
mkdir "$target"
cp "$bundle/compose.yaml" "$target/compose.yaml"
printf 'WEBSITE_IMAGE=%s\nDOMAIN_NAME=%s\n' "$image" "$domain" > "$target/.env"
if [ -f "$bundle/compose.proxy.yaml" ]; then cp "$bundle/compose.proxy.yaml" "$target/compose.proxy.yaml"; fi
rollback() {
  if [ -f "$target/compose.proxy.yaml" ]; then compose "$target" stop proxy || true; fi
  # Stop a failed new API before restoring the old release. Never downgrade or
  # replace its data directory; additive schema compatibility is required.
  if [ "$journal" = true ]; then compose "$target" stop api journal-backups || true; fi
  echo 'Deployment failed; restoring previous configuration.' >&2
  if [ -n "$previous" ] && [ -f "$previous/compose.yaml" ]; then
    if grep -q '^JOURNAL_ENABLED=true$' "$previous/.env"; then
      compose "$previous" up --detach --no-build --pull never --wait --wait-timeout 120 website api journal-backups || true
    else
      compose "$previous" up --detach --no-build --pull never --wait --wait-timeout 120 website || true
    fi
  else
    compose "$target" down || true
  fi
  cp "$work/Caddyfile.previous" /etc/caddy/Caddyfile
  if [ -n "$previous" ] && [ -f "$previous/compose.proxy.yaml" ]; then
    compose "$previous" up --detach --no-build --pull never --wait --wait-timeout 120 proxy || true
  else
    systemctl enable --now caddy || true
    systemctl reload caddy || true
  fi
}
trap 'trap - ERR; rollback' ERR
if [ "$journal" = true ]; then
  test -f "$bundle/api-image.tar"
  test -f "$bundle/compose.production.yaml"
  [[ "${JOURNAL_GITHUB_CLIENT_ID:-}" =~ ^[A-Za-z0-9]+$ ]] || exit 2
  [[ "${JOURNAL_OWNER_GITHUB_ID:-}" =~ ^[0-9]+$ ]] || exit 2
  [[ "${JOURNAL_SECRET_PARAMETER:-}" =~ ^/[A-Za-z0-9/_-]+$ ]] || exit 2
  [[ "${JOURNAL_BACKUP_BUCKET:-}" =~ ^[a-z0-9][a-z0-9.-]+[a-z0-9]$ ]] || exit 2
  docker image load --input "$bundle/api-image.tar"
  test "$(docker image inspect "personal-website-api:$release" --format '{{.Architecture}}')" = arm64
  cp "$bundle/compose.production.yaml" "$target/compose.production.yaml"
  printf 'JOURNAL_ENABLED=true\nAPI_IMAGE=personal-website-api:%s\nDOMAIN_NAME=%s\nJOURNAL_GITHUB_CLIENT_ID=%s\nJOURNAL_OWNER_GITHUB_ID=%s\nJOURNAL_SECRET_PARAMETER=%s\nJOURNAL_BACKUP_BUCKET=%s\n' \
    "$release" "$domain" "$JOURNAL_GITHUB_CLIENT_ID" "$JOURNAL_OWNER_GITHUB_ID" "$JOURNAL_SECRET_PARAMETER" "$JOURNAL_BACKUP_BUCKET" >> "$target/.env"
  install -d -o 65534 -g 65534 -m 700 /var/lib/personal-website/journal
  if [ -n "$previous" ] && grep -q '^JOURNAL_ENABLED=true$' "$previous/.env"; then
    compose "$previous" stop api journal-backups
  fi
  # Check after stopping old workers, before migrations or starting replacements.
  available_kb=$(awk '/MemAvailable:/ {print $2}' /proc/meminfo)
  available_disk_kb=$(df -Pk /var/lib/personal-website/journal | awk 'NR==2 {print $4}')
  if [ "$available_kb" -lt 196608 ] || [ "$available_disk_kb" -lt 786432 ]; then
    echo 'Insufficient capacity for bounded journal containers.' >&2
    rollback; exit 1
  fi
  if ! compose "$target" run --rm --no-deps journal-prepare; then rollback; exit 1; fi
  if ! compose "$target" up --detach --no-build --pull never --wait --wait-timeout 180 api journal-backups; then rollback; exit 1; fi
fi
if ! compose "$target" up --detach --no-build --pull never --wait --wait-timeout 120 website; then
  rollback
  exit 1
fi

if [ -f "$target/compose.proxy.yaml" ]; then
  cat > "$target/proxy.Caddyfile" <<CADDY
{
  admin off
  http_port 8080
  https_port 8443
  log default {
    format filter {
      wrap json
      fields {
        request delete
      }
    }
  }
  servers {
    protocols h1 h2
  }
}
http:// {
  handle /healthz {
    respond "ok" 200
  }
  handle {
    redir https://$domain{uri} 308
  }
}
$domain {
CADDY
  if [ "$journal" = true ]; then
    cat >> "$target/proxy.Caddyfile" <<'CADDY'
  handle /api/* {
    header Cache-Control "no-store"
    header Referrer-Policy "no-referrer"
    reverse_proxy api:8000
  }
CADDY
  else
    cat >> "$target/proxy.Caddyfile" <<'CADDY'
  handle /api/* {
    respond "Journal API is not enabled" 503
  }
CADDY
  fi
  cat >> "$target/proxy.Caddyfile" <<'CADDY'
  handle {
    reverse_proxy website:8080
  }
}
CADDY
  if ! docker run --rm --network none --read-only --tmpfs /tmp:size=16m \
    --cap-drop ALL --security-opt no-new-privileges:true \
    --volume "$target/proxy.Caddyfile:/test/Caddyfile:ro" \
    "$image" validate --config /test/Caddyfile --adapter caddyfile; then rollback; exit 1; fi
  install -d -o 65534 -g 65534 -m 700 /var/lib/personal-website/caddy/data /var/lib/personal-website/caddy/config
  if [ ! -e /var/lib/personal-website/caddy/data/caddy ]; then
    if [ -d /var/lib/caddy/.local/share/caddy ]; then
      cp -a /var/lib/caddy/.local/share/caddy /var/lib/personal-website/caddy/data/caddy
      chown -R 65534:65534 /var/lib/personal-website/caddy
    fi
  fi
  systemctl stop caddy
  if ! compose "$target" up --detach --no-build --pull never --wait --wait-timeout 120 proxy; then rollback; exit 1; fi
  if [ "$(curl --fail --silent --max-time 15 "https://$domain/healthz")" != ok ]; then rollback; exit 1; fi
  if [ "$journal" = true ]; then
    code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 15 "https://$domain/api/editor/entries")
    if [ "$code" != 401 ]; then echo 'Anonymous editing endpoint did not deny access.' >&2; rollback; exit 1; fi
  fi
  if ! systemctl disable caddy; then rollback; exit 1; fi
else
# Keep certificates and HTTPS termination on the host. Only localhost can access
# the container; no certificate state needs to move during the initial cutover.
cat > "$work/Caddyfile" <<CADDY
http:// {
  reverse_proxy 127.0.0.1:8080
}
$domain {
  reverse_proxy 127.0.0.1:8080
}
CADDY
if [ "$journal" = true ]; then
  cat > "$work/Caddyfile" <<CADDY
http:// {
  @api path /api/*
  respond @api 404
  reverse_proxy 127.0.0.1:8080
}
$domain {
  handle /api/* {
    header Cache-Control "no-store"
    header Referrer-Policy "no-referrer"
    reverse_proxy 127.0.0.1:8000
  }
  handle {
    reverse_proxy 127.0.0.1:8080
  }
}
CADDY
fi
if ! caddy validate --config "$work/Caddyfile" --adapter caddyfile; then
  rollback
  exit 1
fi
cp "$work/Caddyfile" /etc/caddy/Caddyfile
if ! systemctl reload caddy || [ "$(curl --fail --silent --max-time 15 http://127.0.0.1/healthz)" != ok ]; then
  rollback
  exit 1
fi
if [ "$journal" = true ]; then
  code=$(curl --silent --output /dev/null --write-out '%{http_code}' --max-time 15 "https://$domain/api/editor/entries")
  if [ "$code" != 401 ]; then echo 'Anonymous editing endpoint did not deny access.' >&2; rollback; exit 1; fi
fi
fi
ln -s "$target" "$root/next"
mv -Tf "$root/next" "$root/current"
trap - ERR

# Retain three releases/images; never prune other projects' images or volumes.
find "$root/releases" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' |
  sort -rn | tail -n +4 | cut -d ' ' -f 2- |
  while IFS= read -r old; do
    old_release=$(basename "$old")
    if [[ "$old_release" =~ ^[0-9]+-[0-9]+$ ]] && [ "$old" != "$target" ]; then
      docker image rm "personal-website:$old_release" || true
      docker image rm "personal-website-api:$old_release" || true
      rm -rf -- "$old"
    fi
  done
echo "Deployed container $image"
