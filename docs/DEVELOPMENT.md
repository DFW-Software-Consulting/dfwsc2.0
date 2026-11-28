# Development and local setup

This guide takes a new checkout from prerequisites to a verified local development environment.

## Prerequisites

- Git
- Node.js `>=22.12.0`
- npm
- Docker Engine with Docker Compose
- A Stripe test-mode secret key for real Checkout or Connect testing

PostgreSQL, Redis, Mailhog, Loki, Promtail, and the Stripe CLI run in Docker. Do not install those services directly for normal development.

## First-time setup

From the repository root:

```sh
cp .env.example .env
npm ci
npm ci --prefix backend
npm ci --prefix front
```

Edit `.env` with local or test values. Never commit `.env`.

Required application values are:

- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `DATABASE_URL`
- `FRONTEND_ORIGIN`
- `JWT_SECRET`
- `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`

`API_BASE_URL` powers the public `/app-config.js` runtime script. The example sets it to the local `/api/v1` URL; set it to the public API v1 URL in production.

For the Docker development stack, the defaults in `.env.example` use the `db` and `mailhog` service names. Nextcloud settings are required for admin login and optional Nextcloud automations, but payment API-key routes continue to work when Nextcloud is unavailable.

## Start the development stack

```sh
make up-build
```

Later starts can use:

```sh
make up
```

The API container installs development dependencies, waits for Postgres, attempts pending Drizzle migrations, and starts with file watching. A migration failure is printed and startup continues, so check the logs rather than assuming the schema is current. The frontend container starts Vite with file watching.

| Service | Local address |
|---|---|
| Frontend | <http://localhost:5173> |
| API health | <http://localhost:4242/api/v1/health> |
| Mailhog UI | <http://localhost:8025> |
| PostgreSQL | `127.0.0.1:5432` |
| Redis | `127.0.0.1:6379` |
| Loki | <http://localhost:3100> |

If another project owns Mailhog's host ports, set these host-only values in `.env`:

```env
MAILHOG_SMTP_PORT=1026
MAILHOG_UI_PORT=8026
```

Containers still reach Mailhog at `mailhog:1025`; only host access changes.

## Stripe webhooks in development

The `stripe-cli` service listens in snapshot mode and forwards events to:

```text
http://api:4242/api/v1/webhooks/stripe
```

The signing secret printed by the active listener must match `STRIPE_WEBHOOK_SECRET` in `.env`. If webhook verification fails after recreating the listener, compare the configured value with:

```sh
docker compose -f docker-compose.base.yml -f docker-compose.dev.yml logs stripe-cli
```

Treat that output as a secret. Do not paste it into issues, docs, or commits.

## Common commands

Run these from the repository root:

| Command | Purpose |
|---|---|
| `make help` | List supported tasks |
| `make up` | Start the existing development stack |
| `make up-build` | Build images and start the development stack |
| `make ps` | Show stack status |
| `make logs` | Follow API logs |
| `make sh` | Open a shell in the API container |
| `make down` | Stop containers and keep database data |
| `make down-v` | Stop containers and delete volumes, including local Postgres data |
| `npm run lint` | Run the repository Biome checks |
| `npm run build` | Build frontend and backend |
| `make test-front` | Run frontend tests locally |
| `make test-back` | Run backend tests in the API container |
| `make test` | Run both test suites |
| `make coverage` | Run backend coverage in Docker |

`make down-v` is destructive. Use it only when intentionally resetting the local database.

## Hot reload outside Docker

Docker is still the preferred way to run PostgreSQL and backend tests. To run an app process on the host:

```sh
npm run dev:backend
npm run dev:frontend
```

Use separate terminals. A host backend needs a host-reachable `DATABASE_URL` such as `postgresql://postgres:postgres@localhost:5432/stripe_portal`, while the Docker API uses `db` as the hostname.

## Database changes

Schema source:

```text
backend/src/db/schema.ts
```

Generate and apply migrations:

```sh
npm run db:generate
npm run db:migrate
```

Read [DATABASE.md](./DATABASE.md) before authoring migrations. Never renumber or rewrite committed migration history. Production uses the one-shot `migrator` service before the API starts.

## Verification

The project-level verification commands are in `.dfwsc/config.json`:

```sh
npm run lint
npm run build
make test
```

CI also type-checks the backend build and test configurations, builds all three Docker images, validates the production Compose file, scans secrets, and enforces coverage thresholds. See `.github/workflows/ci.yml`.

## Troubleshooting

### Port already allocated

Identify the owner:

```sh
docker ps --format 'table {{.Names}}\t{{.Ports}}'
```

Use `MAILHOG_SMTP_PORT` and `MAILHOG_UI_PORT` for Mailhog conflicts. Do not stop another project unless you intend to.

### API starts before it accepts requests

The first start installs container dependencies and applies migrations. Follow:

```sh
make logs
```

Wait for `Server listening` and verify `/api/v1/health`.

### Database health fails

```sh
docker compose -f docker-compose.base.yml -f docker-compose.dev.yml ps
docker compose -f docker-compose.base.yml -f docker-compose.dev.yml logs db
```

Confirm the Docker `DATABASE_URL` uses host `db`, not `localhost`.

### Stripe listener exits

Check its logs. The current CLI requires an explicit event mode; the Compose files use `--all-snapshot`.

### Admin login returns 503

Confirm `NEXTCLOUD_BASE_URL`, `NEXTCLOUD_USERNAME`, and `NEXTCLOUD_APP_PASSWORD`. The service account must be a Nextcloud admin, and allowed users must belong to `ADMIN_NEXTCLOUD_GROUPS`. Two-factor accounts sign in with an app password.

### Rate limiting uses memory

If the API warns that `REDIS_URL` is unset, limits are per process. This is acceptable for a single local API container. Production Compose explicitly points the API at `dfwsc-redis`.
