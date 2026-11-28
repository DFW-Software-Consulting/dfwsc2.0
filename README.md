# DFWSC Payment Portal

Full-stack DFW Software Consulting website and payment platform. The repository combines a React frontend with a Fastify API for Stripe Connect onboarding, Checkout payments, connected-account invoicing, admin operations, and optional Nextcloud workflows.

## Start here

- [Documentation index](./docs/README.md)
- [Development setup](./docs/DEVELOPMENT.md)
- [Architecture](./docs/ARCHITECTURE.md)
- [API route reference](./API_DOCS.md)
- [Client integration guide](./CLIENT_INTEGRATION.md)
- [Production deployment](./docs/COOLIFY_DEPLOYMENT.md)

## Repository layout

```text
.
├── backend/                 Fastify API, Drizzle schema, migrations, and tests
├── front/                   React app, Vite build, prerendering, and nginx config
├── backup/                  Scheduled PostgreSQL backup and restore image
├── docs/                    Maintained engineering and operations documentation
├── docker-compose.base.yml  Shared development services
├── docker-compose.dev.yml   Hot-reload development overrides
├── docker-compose.prod.yml  Production API, migrator, Redis, and backup services
└── Makefile                 Primary local task runner
```

## Stack

- Node.js 22+
- React 18, React Router 7, TanStack Query 5
- Vite 8 and Tailwind CSS 4
- Fastify 5 and TypeScript
- PostgreSQL 17 with Drizzle ORM
- Redis 7
- Stripe Connect and Checkout
- Nextcloud OCS, Forms, Tables, CardDAV, WebDAV, Teams, and Collectives integrations
- Docker Compose for development
- Nginx and Coolify for production

## Quick start

Requirements: Node.js `>=22.12.0`, npm, Docker, and Docker Compose.

```sh
cp .env.example .env
npm ci
npm ci --prefix backend
npm ci --prefix front
make up-build
```

Fill `.env` with test or local credentials before starting. Never commit it.

Local services:

- Frontend: <http://localhost:5173>
- API health: <http://localhost:4242/api/v1/health>
- Mailhog: <http://localhost:8025>
- Loki: <http://localhost:3100>

If Mailhog's ports are in use, set `MAILHOG_SMTP_PORT` and `MAILHOG_UI_PORT` in `.env`. See [docs/DEVELOPMENT.md](./docs/DEVELOPMENT.md) for the complete setup and troubleshooting guide.

## Common commands

```sh
make help
make up
make ps
make logs
make test
make down
```

Verification:

```sh
npm run lint
npm run build
make test
```

`make down-v` deletes development volumes, including the local PostgreSQL data.

## Runtime boundaries

### Frontend

The frontend serves the public marketing site, admin dashboard, onboarding pages, payment status pages, and API-key recovery flows. Production builds prerender public pages and serve private application routes as a no-index SPA.

### Backend

The API is rooted at `/api/v1` except for `/app-config.js`. It provides:

- Nextcloud-backed admin login and JWT authorization
- API-key authentication for client integrations
- Stripe Express account provisioning and onboarding
- Stripe Checkout payments and payment-ledger status
- Optional connected-account customer and invoice APIs
- Stripe and Nextcloud webhook handlers
- Optional Nextcloud sales, onboarding, billing, mirror, and Cerebo workflows

See [API_DOCS.md](./API_DOCS.md) for the route inventory and [docs/BACKEND.md](./docs/BACKEND.md) for behavior.

### Production

Production uses separate frontend and backend resources:

- Backend Compose resource: migrator, API, Redis, and backup containers
- External or Coolify-managed PostgreSQL
- Separate frontend Nginx application

See [docs/COOLIFY_DEPLOYMENT.md](./docs/COOLIFY_DEPLOYMENT.md) and [docs/BACKUP.md](./docs/BACKUP.md).

## Security

- Never commit `.env`, API keys, signing secrets, app passwords, database credentials, or JWT secrets.
- Use Stripe test mode for local development.
- Admin login requires Nextcloud and membership in an allowed group.
- Client routes use `X-Api-Key`; payment writes also require `Idempotency-Key`.
- Do not run production migrations, restores, or deployments from local setup commands.

## License

ISC
