# DFWSC Payment Portal documentation

This directory is the maintained documentation set for the DFWSC payment portal. Start here rather than relying on old plans, review reports, or package-level notes.

## Read by task

| Task | Start here | Then read |
|---|---|---|
| Set up the repository | [DEVELOPMENT.md](./DEVELOPMENT.md) | Root [README.md](../README.md) |
| Understand the system | [ARCHITECTURE.md](./ARCHITECTURE.md) | [BACKEND.md](./BACKEND.md), [FRONTEND.md](./FRONTEND.md) |
| Integrate with the API | [API_DOCS.md](../API_DOCS.md) | [CLIENT_INTEGRATION.md](../CLIENT_INTEGRATION.md) |
| Change backend behavior | [BACKEND.md](./BACKEND.md) | [DATABASE.md](./DATABASE.md), [STRIPE.md](./STRIPE.md) |
| Change frontend behavior | [FRONTEND.md](./FRONTEND.md) | [STYLES.md](./STYLES.md) |
| Change the schema | [DATABASE.md](./DATABASE.md) | `backend/src/db/schema.ts`, `backend/drizzle/` |
| Work on Stripe | [STRIPE.md](./STRIPE.md) | [BACKEND.md](./BACKEND.md), [CLIENT_INTEGRATION.md](../CLIENT_INTEGRATION.md) |
| Deploy | [COOLIFY_DEPLOYMENT.md](./COOLIFY_DEPLOYMENT.md) | [BACKUP.md](./BACKUP.md) |
| Restore data | [BACKUP.md](./BACKUP.md) | `backup/scripts/restore.sh` |

## Document map

- [DEVELOPMENT.md](./DEVELOPMENT.md) — prerequisites, installation, local stack, commands, testing, migrations, and troubleshooting.
- [ARCHITECTURE.md](./ARCHITECTURE.md) — system boundaries, request paths, major flows, security, and runtime topology.
- [BACKEND.md](./BACKEND.md) — authentication, route contracts, resilience, Nextcloud automations, and background jobs.
- [FRONTEND.md](./FRONTEND.md) — routes, state, API access, rendering, SEO, and frontend organization.
- [DATABASE.md](./DATABASE.md) — tables, constraints, migration policy, and persistence rules.
- [STRIPE.md](./STRIPE.md) — Connect accounts, Checkout, fees, webhooks, platform billing, and invoicing rollout.
- [STYLES.md](./STYLES.md) — design tokens, accessibility, responsive layout, motion, and component conventions.
- [COOLIFY_DEPLOYMENT.md](./COOLIFY_DEPLOYMENT.md) — production resources, environment, deployment order, and diagnostics.
- [BACKUP.md](./BACKUP.md) — scheduled dumps, remote copies, restore drills, and health checks.
- [PAYPAL_TO_STRIPE_MIGRATION.md](./PAYPAL_TO_STRIPE_MIGRATION.md) — historical migration context; not a current operations guide.
- [API_DOCS.md](../API_DOCS.md) — current route inventory and authentication matrix.
- [CLIENT_INTEGRATION.md](../CLIENT_INTEGRATION.md) — integrator-facing payment and connected-account invoicing examples.

## Sources of truth

Documentation explains the implementation, but these files are authoritative when behavior changes:

| Concern | Source |
|---|---|
| Registered backend routes | `backend/src/app.ts`, `backend/src/routes/`, `backend/src/cerebo/routes.ts` |
| Backend validation and limits | Route schemas and `backend/src/lib/constants.ts` |
| Database schema | `backend/src/db/schema.ts`, then `backend/drizzle/` for migration history |
| Frontend routes | `front/src/routes.js` |
| Frontend metadata and public routes | `front/src/seo/meta.js`, `front/src/seo/`, `front/nginx.conf` |
| Environment variables | `.env.example`, `backend/src/lib/env.ts`, `docker-compose.prod.yml` |
| Local commands | `Makefile`, root and package `package.json` files |
| Production topology | `docker-compose.prod.yml`, `backend/Dockerfile`, `front/Dockerfile`, `backup/Dockerfile` |
| CI requirements | `.github/workflows/ci.yml`, `.husky/` |

## Maintenance rules

1. Update the relevant guide in the same change as a route, schema, environment, deployment, or workflow change.
2. Link to a detailed guide instead of copying long contracts into several files.
3. Never include credentials, live webhook secrets, client PII, or private API keys.
4. Label historical plans and migration notes as historical; do not treat them as current behavior.
5. Verify commands from the repository root unless a guide explicitly changes directories.
6. Keep examples on test credentials and placeholder domains.
