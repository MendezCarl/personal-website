#!/usr/bin/env bash
# Upload a prebuilt container bundle, then deploy through the restricted SSM document.
set -euo pipefail
export AWS_REGION="${AWS_REGION:-us-east-2}"
export AWS_DEFAULT_REGION="$AWS_REGION"
export AWS_PAGER=""
stack="${STACK_NAME:-personal-website}"
release="${RELEASE_ID:-$(date +%s)-1}"
[[ "$release" =~ ^[0-9]+-[0-9]+$ ]] || { echo 'Invalid release ID' >&2; exit 1; }
archive="${1:?Usage: bash scripts/deployment/deploy-ec2.sh RELEASE_ARCHIVE}"
test -s "$archive"
outputs=$(aws cloudformation describe-stacks --stack-name "$stack" --query 'Stacks[0].Outputs' --output json)
output() { jq -er --arg key "$1" '.[] | select(.OutputKey == $key) | .OutputValue' <<< "$outputs"; }
bucket=$(output ArtifactBucket)
instance=$(output InstanceId)
document=$(output DeployDocumentName)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
checksum=$(shasum -a 256 "$archive" | awk '{print $1}')
aws s3 cp "$archive" "s3://$bucket/releases/$release.tar.gz" --only-show-errors
parameters=$(jq -nc --arg release "$release" --arg checksum "$checksum" '{Release:[$release],Checksum:[$checksum]}')
command_id=$(aws ssm send-command --instance-ids "$instance" --document-name "$document" --document-version '$LATEST' \
  --parameters "$parameters" --timeout-seconds 600 \
  --comment "personal-website release $release" --query 'Command.CommandId' --output text)
echo "SSM command: $command_id"
for ((attempt=0; attempt<480; attempt++)); do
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
