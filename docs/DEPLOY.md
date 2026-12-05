# personal-website on EC2

Production journal deployment is prepared separately; see
[Docker runtime, Parameter Store, backups and activation](PRODUCTION_JOURNAL.md).
The historical static-only instructions below apply until that rollout is enabled.


## Public documentation

This guide is intentionally safe to publish. Run commands from the repository
root. Retrieve current resource IDs and addresses from CloudFormation outputs
rather than recording deployment-specific values here. Keep incident notes and
account security findings in a private location, not this public repository.

Never commit AWS credentials, GitHub tokens, SSH private keys, `.env` secrets, or
SSM session output that could contain sensitive data. If a secret is committed,
revoke or rotate it immediately; deleting the file does not remove Git history.
Moving documentation into `docs/` does not change its visibility.

## Architecture and constraints

- CloudFormation stack: `personal-website`, region: `us-east-2`.
- One Ubuntu 24.04 ARM64 `t4g.nano`, 8 GiB encrypted gp3 disk, 1 GiB swap.
- Host Caddy renews HTTPS certificates and proxies to `127.0.0.1:8080`.
- Docker Compose runs the static frontend in a non-root, read-only Caddy container.
  Nothing is built on EC2; CI packages a prebuilt ARM64 image.
- Dedicated public subnet/VPC; only inbound TCP 80/443, no SSH or SSH keys.
  Public web ingress is intentional. Outbound internet supports SSM, S3, updates,
  and ACME. No load balancer, NAT Gateway, Route 53 hosted zone, or CDN charges.
- Elastic IP keeps Namecheap's DNS target stable across instance stops/starts.
- Private encrypted/versioned S3 stores deployment bundles, not the live site.
- GitHub OIDC trusts **only `MendezCarl/personal-website` on `main`**. No AWS keys
  are stored in GitHub. PRs build but never deploy, including stacked feature PRs. Merging a PR
  triggers deployment through the resulting push to `main`.
- CI may upload release objects and invoke one restricted SSM document on this
  instance. It cannot change infrastructure or invoke other SSM documents.
  **The verified bundle includes a root-run deployment script**, so main-branch
  authors are trusted host operators, not merely content editors. Protect `main`
  with PR reviews and the `build` check in GitHub rulesets.
- Bundles are checksum-verified before extracting/loading the image. Compose waits
  for container health; failed startup/proxy checks attempt to restore the previous
  release. A single-container replacement can cause brief downtime, not an atomic
  or zero-downtime rollout. Keep five local releases/images; S3 expires bundles
  after 90 days (old object versions after 30 days). Larger image archives increase
  S3 storage/transfer and CI artifact usage compared with the original static files.

Expect approximately **$8–12/month**, not a live pricing quote: EC2, EBS, and a
public IPv4 address, plus S3/requests and traffic. The IPv4 address alone is about
$3.65/month at $0.005/hour. No free-tier credit is assumed. Standard CPU credits
avoid surplus-credit charges, but sustained load can throttle this small server.
A single instance is not highly available. This setup does not add paid alarms
or centralized logs. Account-level CloudTrail/monitoring are separate concerns.

## 1. Provision or update infrastructure

### Existing static EC2 deployment

Before merging the Docker workflow, update the stack's SSM document from this
branch. Otherwise, the old static-file deployment document cannot install the new
container bundles. Create/review a CloudFormation change set first: the intended
runtime change is the deployment document, **not replacement of EC2, its disk, or
the Elastic IP**. The launch-template bootstrap deliberately remains unchanged.

On the first Docker deployment, the verified helper installs Ubuntu's `docker.io`
and `docker-compose-v2` packages and enables Docker. It leaves the old static site
and host certificate storage intact. Expect additional setup time on the nano
instance. After the container is healthy, it reloads host Caddy to proxy to it.
Subsequent releases replace the container without reprovisioning the instance.

### New deployment (creates billable resources)

Requires AWS CLI v2 authenticated to the intended account, permission to create
IAM/network/EC2/S3/SSM resources, and `jq`. Local frontend builds use Node 24 and
pnpm 11.6.0. The FastAPI scaffold is local-only and is not deployed by this flow.
Confirm account before deployment:

```bash
aws sts get-caller-identity
aws cloudformation validate-template \
  --region us-east-2 --template-body file://infrastructure/personal-website.yaml
aws cloudformation deploy \
  --region us-east-2 \
  --stack-name personal-website \
  --template-file infrastructure/personal-website.yaml \
  --capabilities CAPABILITY_IAM \
  --tags Project=personal-website
aws cloudformation describe-stacks --region us-east-2 \
  --stack-name personal-website --query 'Stacks[0].Outputs' --output table
```

The template creates an account-global GitHub OIDC provider. If a provider for
`token.actions.githubusercontent.com` already exists, adapt the template to reuse
its ARN rather than trying to create a duplicate.

Stack completion **does not imply bootstrap completion**. Allow several minutes
for package installation, then use EC2 Console → Connect → Session Manager:

```bash
sudo cloud-init status --wait
sudo test -f /var/lib/personal-website-ready
sudo systemctl status caddy snap.amazon-ssm-agent.amazon-ssm-agent.service
```

For failures, inspect `/var/log/cloud-init-output.log` and `journalctl -u caddy`.
SSM registration can lag instance startup. CLI Session Manager additionally needs
the AWS Session Manager plugin locally; browser access does not.

## 2. Configure GitHub and deploy

Set a **repository variable**, not a secret or environment, from the stack output:

```bash
role=$(aws cloudformation describe-stacks --region us-east-2 \
  --stack-name personal-website \
  --query "Stacks[0].Outputs[?OutputKey=='DeployRoleArn'].OutputValue | [0]" \
  --output text)
gh variable set AWS_DEPLOY_ROLE_ARN --body "$role" \
  --repo MendezCarl/personal-website
```

Review/commit the migration files, preserving any unrelated local content edits,
then merge to `main`. `.github/workflows/ec2.yml` builds PRs and deploys main pushes.
The workflow can also be run manually on `main`. Non-main branches cannot assume
the role. Adding a GitHub environment later changes the OIDC subject and requires
an intentional IAM trust-policy update.

For a first deployment before merging, after confirming the local source is the
version you want published:

```bash
export RELEASE_ID="$(date +%s)-1"
bash scripts/deployment/package-docker.sh /tmp/personal-website-release.tar.gz
WEBSITE_IMAGE="personal-website:$RELEASE_ID" bash tests/deployment/test-docker.sh
bash scripts/deployment/deploy-ec2.sh /tmp/personal-website-release.tar.gz
```

Check `http://<PublicIp>/` in a browser and confirm the actual site, not the initial
placeholder. Builds run locally/in CI, never on the small EC2 instance. Docker
and the Buildx/Compose plugins are required locally; x86 hosts also need ARM64
emulation (CI configures QEMU). See [Docker development](DOCKER.md).

## 3. Namecheap DNS cutover

First verify the authoritative nameservers (`dig NS carlmen.dev`). Buying a domain
at Namecheap does not necessarily mean Namecheap hosts its DNS. If using Namecheap
BasicDNS, go to **Domain List → Manage → Advanced DNS → Host Records**.

1. Record the current GitHub Pages records so you can undo the change. Lower TTL
   ahead of cutover if possible.
2. Replace the `@` host's GitHub Pages A/ALIAS/URL Redirect records with one **A**
   record: host `@`, value the stack's `PublicIp`, TTL Automatic or 5 minutes.
3. Remove any apex AAAA records pointing at GitHub Pages: this server has no IPv6
   address. Preserve unrelated MX, TXT, CAA, and verification records. If CAA is
   restrictive, ensure `letsencrypt.org` is authorized to issue certificates.
4. Keep the existing `www` record unchanged unless intentionally migrating that
   hostname too. This template configures only `carlmen.dev`, not `www.carlmen.dev`.
5. Once DNS reaches EC2, Caddy obtains a certificate automatically. Ports 80 and
   443 must remain reachable. `.dev` is HSTS-preloaded, so browsers require working
   HTTPS; expect a brief issuance/propagation window at cutover.

Verify from another network too:

```bash
dig +short A carlmen.dev
dig +short AAAA carlmen.dev
curl --fail --head https://carlmen.dev/
```

Leave GitHub Pages enabled during propagation. Its workflow becomes a **manual
fallback**; the existing Pages deployment remains served until you disable Pages.
After the new HTTPS site is stable, disable GitHub Pages in repository Settings →
Pages and remove the legacy `.github/workflows/deploy.yml` and `apps/web/public/CNAME` if
no longer needed. Neither affects the EC2 site.

## Operations and recovery

- **Deploy failure:** inspect GitHub's SSM command output and `sudo docker compose`
  logs. Bootstrap must finish before deploying. Download/checksum failures happen
  before changing the running container. Failed container/proxy checks attempt
  rollback; confirm its health rather than assuming recovery succeeded. After a
  timeout, inspect the SSM command before starting another run.
- **Rollback container:** use Session Manager and a retained release under
  `/opt/personal-website/releases`. For example, replace `KNOWN_GOOD` below:
  ```bash
  release=/opt/personal-website/releases/KNOWN_GOOD
  sudo docker compose --project-name personal-website \
    --env-file "$release/.env" --file "$release/compose.yaml" \
    up --detach --no-build --pull never --wait --wait-timeout 120
  sudo ln -s "$release" /opt/personal-website/next
  sudo mv -Tf /opt/personal-website/next /opt/personal-website/current
  curl --fail http://127.0.0.1/healthz
  ```
  Alternatively, revert the bad commit on `main` and let CI deploy a new image.
- **Undo the first Docker cutover:** restore `/etc/caddy/Caddyfile.pre-docker` to
  `/etc/caddy/Caddyfile`, validate it, and reload Caddy. It points at the retained
  pre-Docker static site. Stop the Compose project only after verifying recovery.
- **Rollback hosting:** while Pages is still enabled, restore the saved Namecheap
  records. DNS caches mean rollback is not instantaneous. The manual Pages workflow
  can rebuild it if required.
- **Maintenance:** Ubuntu unattended upgrades provide security updates; periodically
  review pending updates/reboots, disk space (`df -h`), Docker/Caddy/SSM health, and
  access. Rebuild/redeploy images to pick up container base-image security updates;
  OS updates do not patch an existing image. Container logs are size-limited.
  Reboot during a maintenance window. Caddy certificate state lives in
  `/var/lib/caddy`; loss/replacement requires certificate reissuance.
- **Infrastructure updates:** review a CloudFormation change set first. User data
  runs only on first boot; changing it is not a reliable way to reconfigure an
  existing instance. Instance/AMI replacement causes downtime and requires site
  redeployment. Do not recreate the Elastic IP without updating DNS. A nano may
  need upgrading if traffic or operational tasks exceed its capacity.
- **Deletion:** deleting the stack stops the service and releases its IP. The
  artifact bucket is intentionally retained and continues incurring storage
  charges until its versions are explicitly removed. Review effects before any
  deletion. Other stacks must not depend on this stack-owned OIDC provider.
