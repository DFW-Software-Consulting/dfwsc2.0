# DFWSC backend

Fastify 5 and TypeScript API for the DFWSC payment portal.

## Documentation

- [Project documentation index](../docs/README.md)
- [Development setup](../docs/DEVELOPMENT.md)
- [Backend architecture and behavior](../docs/BACKEND.md)
- [API route reference](../API_DOCS.md)
- [Database and migrations](../docs/DATABASE.md)
- [Stripe integration](../docs/STRIPE.md)

## Commands

Run the full backend stack and tests through Docker from the repository root:

```sh
make up-build
make test-back
make logs
```

Package commands:

```sh
npm ci --prefix backend
npm run build --prefix backend
npm run db:generate --prefix backend
npm run db:migrate --prefix backend
```

Backend tests require PostgreSQL. Prefer `make test-back`; it runs them in the development API container with the correct `DATABASE_URL`.

Requirements and environment variables are documented in [docs/DEVELOPMENT.md](../docs/DEVELOPMENT.md) and the root [`.env.example`](../.env.example). Node.js `>=22.12.0` is required.

