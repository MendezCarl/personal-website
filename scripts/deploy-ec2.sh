#!/usr/bin/env bash
# Shared by GitHub Actions and the initial local deployment.
set -euo pipefail
export AWS_REGION="${AWS_REGION:-us-east-2}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""
stack="${STACK_NAME:-personal-website}"
release="${RELEASE_ID:-$(date +%s)-1}"
[[ "$release" =~ ^[0-9]+-[0-9]+$ ]] || { echo 'Invalid release ID' >&2; exit 1; }
test -s dist/index.html
outputs=$(aws cloudformation describe-stacks --stack-name "$stack" --query 'Stacks[0].Outputs' --output json)
output() { jq -er --arg key "$1" '.[] | select(.OutputKey == $key) | .OutputValue' <<< "$outputs"; }
bucket=$(output ArtifactBucket)
instance=$(output InstanceId)
document=$(output DeployDocumentName)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
# COPYFILE_DISABLE prevents macOS metadata files in locally built releases.
COPYFILE_DISABLE=1 tar -czf "$work/site.tar.gz" -C dist .
checksum=$(shasum -a 256 "$work/site.tar.gz" | awk '{print $1}')
aws s3 cp "$work/site.tar.gz" "s3://$bucket/releases/$release.tar.gz" --only-show-errors
parameters=$(jq -nc --arg release "$release" --arg checksum "$checksum" '{Release:[$release],Checksum:[$checksum]}')
command_id=$(aws ssm send-command --instance-ids "$instance" --document-name "$document" \
  --parameters "$parameters" --timeout-seconds 600 \
  --comment "personal-website release $release" --query 'Command.CommandId' --output text)
echo "SSM command: $command_id"
for ((attempt=0; attempt<180; attempt++)); do
  if result=$(aws ssm get-command-invocation --command-id "$command_id" --instance-id "$instance" --output json 2>"$work/error"); then
    status=$(jq -r '.Status' <<< "$result")
    case "$status" in
      Success)
        jq -r '.StandardOutputContent' <<< "$result"
        echo "Website deployed. Public IP: $(output PublicIp)"
        exit 0 ;;
      Pending|InProgress|Delayed) ;;
      *)
        jq -r '.Status, .StandardOutputContent, .StandardErrorContent' <<< "$result" >&2
        exit 1 ;;
    esac
  elif ! grep -q InvocationDoesNotExist "$work/error"; then
    # Report authentication/authorization errors rather than masking them.
    printf '%s\n' "$(<"$work/error")" >&2
    exit 1
  fi
  sleep 5
done
echo "Timed out waiting for deployment; inspect SSM command $command_id before retrying." >&2
exit 1
