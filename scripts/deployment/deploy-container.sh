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
printf 'WEBSITE_IMAGE=%s\n' "$image" > "$target/.env"
compose() {
  docker compose --project-name personal-website --env-file "$1/.env" \
    --file "$1/compose.yaml" "${@:2}"
}
rollback() {
  echo 'Deployment failed; restoring previous configuration.' >&2
  if [ -n "$previous" ] && [ -f "$previous/compose.yaml" ]; then
    compose "$previous" up --detach --no-build --pull never --wait --wait-timeout 120 website || true
  else
    compose "$target" down || true
  fi
  cp "$work/Caddyfile.previous" /etc/caddy/Caddyfile
  systemctl reload caddy || true
}
if ! compose "$target" up --detach --no-build --pull never --wait --wait-timeout 120 website; then
  rollback
  exit 1
fi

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
if ! caddy validate --config "$work/Caddyfile" --adapter caddyfile; then
  rollback
  exit 1
fi
cp "$work/Caddyfile" /etc/caddy/Caddyfile
if ! systemctl reload caddy || [ "$(curl --fail --silent --max-time 15 http://127.0.0.1/healthz)" != ok ]; then
  rollback
  exit 1
fi
ln -s "$target" "$root/next"
mv -Tf "$root/next" "$root/current"

# Retain five releases/images; never prune other projects' images or volumes.
find "$root/releases" -mindepth 1 -maxdepth 1 -type d -printf '%T@ %p\n' |
  sort -rn | tail -n +6 | cut -d ' ' -f 2- |
  while IFS= read -r old; do
    old_release=$(basename "$old")
    if [[ "$old_release" =~ ^[0-9]+-[0-9]+$ ]] && [ "$old" != "$target" ]; then
      docker image rm "personal-website:$old_release" || true
      rm -rf -- "$old"
    fi
  done
echo "Deployed container $image"
