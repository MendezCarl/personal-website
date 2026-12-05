# personal-website on EC2

## Initial deployment

- Stack created successfully in `us-east-2`.
- Instance: `i-019d6b7019890dd64`; Elastic IP: **`3.141.87.249`**.
- Committed site revision `ccf6cce` deployed and checked over HTTP, including its
  JavaScript asset. Uncommitted content changes were excluded.
- GitHub repository variable `AWS_DEPLOY_ROLE_ARN` is configured. Automatic
  deployment starts once the workflow is committed and merged into `main`.
- DNS is unchanged; HTTPS on EC2 remains pending DNS cutover.
- Previous apex A records (GitHub Pages): `185.199.108.153`, `185.199.109.153`,
  `185.199.110.153`, `185.199.111.153`. Confirm records in Namecheap before editing.
- AWS stack creation returned no validation errors. Local infrastructure scanning
  tools were unavailable; no automated compliance scan was run. No configured
  CloudTrail trail was found; durable audit retention remains a separate task.

## Architecture and constraints

- CloudFormation stack: `personal-website`, region: `us-east-2`.
- One Ubuntu 24.04 ARM64 `t4g.nano`, 8 GiB encrypted gp3 disk, 1 GiB swap.
- Caddy serves Vite's `dist/` and renews HTTPS certificates automatically.
- Dedicated public subnet/VPC; only inbound TCP 80/443, no SSH or SSH keys.
  Public web ingress is intentional. Outbound internet supports SSM, S3, updates,
  and ACME. No load balancer, NAT Gateway, Route 53 hosted zone, or CDN charges.
- Elastic IP keeps Namecheap's DNS target stable across instance stops/starts.
- Private encrypted/versioned S3 stores deployment bundles, not the live site.
- GitHub OIDC trusts **only `MendezCarl/personal-website` on `main`**. No AWS keys
  are stored in GitHub. PRs targeting `main` build but never deploy. Merging a PR
  triggers deployment through the resulting push to `main`.
- CI may upload release objects and invoke one restricted SSM document on this
  instance. It cannot change infrastructure or run arbitrary SSM shell documents.
  Nevertheless, code merged to `main` controls the public site's content: protect
  `main` with PR reviews and the `build` check in GitHub rulesets.
- Releases are checksum-verified before an atomic symlink switch. Failed local
  HTTP checks restore the previous symlink. Keep five local releases; S3 expires
  bundles after 90 days (old object versions after 30 days).

Expect approximately **$8–12/month**, not a live pricing quote: EC2, EBS, and a
public IPv4 address, plus S3/requests and traffic. The IPv4 address alone is about
$3.65/month at $0.005/hour. No free-tier credit is assumed. Standard CPU credits
avoid surplus-credit charges, but sustained load can throttle this small server.
A single instance is not highly available. This setup does not add paid alarms
or centralized logs. Account-level CloudTrail/monitoring are separate concerns.

## 1. Provision (creates billable resources)

Requires AWS CLI v2 authenticated to the intended account, permission to create
IAM/network/EC2/S3/SSM resources, and `jq`. Local build uses Node 24 and npm.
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
its ARN rather than trying to create a duplicate. No provider existed during the
initial account inspection.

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
npm ci
npm run build
bash scripts/deploy-ec2.sh
```

Check `http://<PublicIp>/` in a browser and confirm the actual site, not the initial
placeholder. Builds run locally/in CI, never on the small EC2 instance.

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
Pages and remove the legacy `.github/workflows/deploy.yml` and `public/CNAME` if
no longer needed. Neither affects the EC2 site.

## Operations and recovery

- **Deploy failure:** inspect GitHub's SSM command output. Bootstrap must finish
  before deploying. A failed download/checksum/extraction leaves the live symlink
  unchanged. After a timeout, inspect the SSM command before starting another run.
- **Rollback content:** use Session Manager, find a known-good directory under
  `/srv/personal-website/releases`, then atomically switch back:
  ```bash
  sudo ln -s /srv/personal-website/releases/KNOWN_GOOD /srv/personal-website/next
  sudo mv -Tf /srv/personal-website/next /srv/personal-website/current
  curl --fail http://127.0.0.1/ -o /dev/null
  ```
  Alternatively, revert the bad commit on `main` and let CI deploy a fresh release.
- **Rollback hosting:** while Pages is still enabled, restore the saved Namecheap
  records. DNS caches mean rollback is not instantaneous. The manual Pages workflow
  can rebuild it if required.
- **Maintenance:** Ubuntu unattended upgrades provide security updates; periodically
  review pending updates/reboots, disk space (`df -h`), Caddy/SSM health, and access.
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
