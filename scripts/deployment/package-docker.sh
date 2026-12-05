#!/usr/bin/env bash
# Build once in CI; EC2 loads this image without rebuilding or registry login.
set -euo pipefail
release="${RELEASE_ID:?Set RELEASE_ID to a numeric run-id and attempt, e.g. 123-1}"
[[ "$release" =~ ^[0-9]+-[0-9]+$ ]] || { echo 'Invalid release ID' >&2; exit 1; }
output="${1:?Usage: bash scripts/deployment/package-docker.sh OUTPUT_ARCHIVE}"
image="personal-website:$release"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
docker buildx build --platform linux/arm64 --load --tag "$image" .
test "$(docker image inspect "$image" --format '{{.Architecture}}')" = arm64
docker image save --output "$work/image.tar" "$image"
api_image="personal-website-api:$release"
docker buildx build --platform linux/arm64 --load --tag "$api_image" -f apps/api/Dockerfile .
test "$(docker image inspect "$api_image" --format '{{.Architecture}}')" = arm64
docker image save --output "$work/api-image.tar" "$api_image"
cp compose.production.yaml "$work/compose.production.yaml"
cp compose.proxy.yaml "$work/compose.proxy.yaml"
cp compose.yaml "$work/compose.yaml"
cp scripts/deployment/deploy-container.sh "$work/deploy-container.sh"
COPYFILE_DISABLE=1 tar -czf "$output" -C "$work" image.tar api-image.tar compose.yaml compose.production.yaml compose.proxy.yaml deploy-container.sh
echo "Packaged $image in $output"
