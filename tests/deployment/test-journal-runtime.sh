#!/usr/bin/env bash
# Real non-root image/volumes, fake AWS transport; never uses personal credentials.
set -euo pipefail
image="${API_IMAGE:-personal-website-api:production-test}"
data=$(docker volume create)
secrets=$(docker volume create)
container="journal-runtime-test-$$"
cleanup() {
  docker rm -f "$container" >/dev/null 2>&1 || true
  docker volume rm "$data" "$secrets" >/dev/null
}
trap cleanup EXIT

docker run --rm -i --network none --read-only --memory 96m --memory-swap 128m \
  --cap-drop ALL --security-opt no-new-privileges:true --tmpfs /tmp:size=16m \
  --mount "type=volume,src=$data,dst=/var/lib/personal-website" \
  --mount "type=volume,src=$secrets,dst=/run/journal-secrets" \
  -e JOURNAL_DATABASE_PATH=/var/lib/personal-website/journal.sqlite3 \
  -e GITHUB_CLIENT_SECRET_FILE=/run/journal-secrets/github-client-secret \
  -e JOURNAL_SECRET_PARAMETER=/website/test -e JOURNAL_BACKUP_BUCKET=test-backups \
  "$image" python - <<'PY'
import io
import resource
import subprocess
import sys
from app import operations
class SSM:
    def get_parameter(self, **kwargs):
        return {'Parameter': {'Type': 'SecureString', 'Value': 'test-only-not-a-real-secret'}}
class S3:
    objects = {}
    def put_object(self, **kwargs):
        self.objects[kwargs['Key']] = kwargs['Body'].read()
        return {'VersionId': 'test-version'}
    def get_object(self, **kwargs):
        return {'Body': io.BytesIO(self.objects[kwargs['Key']])}
s3 = S3()
operations.aws_client = lambda service: SSM() if service == 'ssm' else s3
operations.prepare()
operations.check()
subprocess.run([sys.executable, "-m", "app.backup_health"], check=True)
print('Operations peak RSS (KiB):', resource.getrusage(resource.RUSAGE_SELF).ru_maxrss)
PY

docker run --detach --name "$container" --read-only --memory 96m --memory-swap 128m \
  --cap-drop ALL --security-opt no-new-privileges:true --tmpfs /tmp:size=16m \
  --publish 127.0.0.1:18001:8000 \
  --mount "type=volume,src=$data,dst=/var/lib/personal-website" \
  --mount "type=volume,src=$secrets,dst=/run/journal-secrets,readonly" \
  -e JOURNAL_DATABASE_PATH=/var/lib/personal-website/journal.sqlite3 \
  -e JOURNAL_ORIGIN=https://example.com -e GITHUB_CLIENT_ID=testClient \
  -e JOURNAL_OWNER_GITHUB_ID=196239342 -e AWS_EC2_METADATA_DISABLED=true \
  -e GITHUB_CLIENT_SECRET_FILE=/run/journal-secrets/github-client-secret \
  "$image" >/dev/null
for ((attempt=0; attempt<30; attempt++)); do
  if curl --fail --silent http://127.0.0.1:18001/api/health >/dev/null; then break; fi
  sleep 1
done
test "$(curl --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:18001/api/editor/entries)" = 401
test "$(curl --silent --output /dev/null --write-out '%{http_code}' http://127.0.0.1:18001/api/auth/github/login)" = 302
test "$(docker inspect --format '{{.Config.User}}' "$container")" = 65534:65534
docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$container" | grep -q GITHUB_CLIENT_SECRET_FILE
if docker inspect --format '{{range .Config.Env}}{{println .}}{{end}}' "$container" | grep -q '^GITHUB_CLIENT_SECRET='; then exit 1; fi
docker stats --no-stream --format '{{.MemUsage}}' "$container"
echo 'Docker journal preparation, secret-file auth, limits and denial checks passed.'
