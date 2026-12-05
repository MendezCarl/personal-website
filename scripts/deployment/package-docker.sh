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
cp compose.yaml "$work/compose.yaml"
cp scripts/deployment/deploy-container.sh "$work/deploy-container.sh"
COPYFILE_DISABLE=1 tar -czf "$output" -C "$work" image.tar compose.yaml deploy-container.sh
echo "Packaged $image in $output"
