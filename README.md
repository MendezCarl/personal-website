# Personal website

Personal portfolio built with React, TypeScript, and Vite.

## Documentation

- [Entries guide](docs/ENTRIES.md): add and organize the site's Markdown entries.
- [AWS deployment](docs/DEPLOY.md): provision EC2, configure CI, enable HTTPS, and recover deployments.
- [Docker guide](docs/DOCKER.md): build, test, and deploy the containerized frontend.

## Local development

Use Node.js 24 and npm. Run commands from the repository root:

```bash
npm ci
npm run dev
```

## Checks and production build

```bash
npm run lint
npm run build
npm run preview
```

Vite writes the production site to `dist/`. The preview command serves that build
locally; it is not the production web server.

## Project layout

- `src/`: React application, styles, and website content.
- `src/content/`: Markdown entries published on the website; these are not developer docs.
- `public/`: static assets copied into the build.
- `docs/`: developer and deployment guides, not included in the website build.
- `Dockerfile`, `compose.yaml`, `docker/`: container build, runtime settings, and web server config.
- `infrastructure/`: AWS CloudFormation template.
- `scripts/`: deployment automation.
- `.github/workflows/`: PR validation and main-branch deployments.

## Public repository safety

Everything committed here, including `docs/`, is publicly readable. Deployment
instructions may be public, but credentials, tokens, private keys, sensitive
session output, and private operational notes must stay out of the repository.
Resource identifiers are not authentication secrets; use CloudFormation outputs
to look up current values rather than hardcoding them in documentation.
