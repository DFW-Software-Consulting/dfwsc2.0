# Cerebo module (client and project tracking)

Schema reference: [docs/DATABASE.md](../DATABASE.md) ("Cerebo schema"). Flag and env names: [docs/ENVIRONMENT.md](../ENVIRONMENT.md). Admin auth: [auth-security.md](auth-security.md). Code: `backend/src/cerebo/`.

## What it is
An admin-only tracker of each client's projects, milestones and links to external resources (Nextcloud Deck boards, folders, Talk rooms, collectives, contacts, calendars), plus an audit trail. It is not part of the payment flow and no frontend code uses it.

## Gate and isolation
- `app.ts` imports `./cerebo/routes` and registers it at `/api/v1/cerebo` only when `CEREBO_ENABLED` is exactly `true` (read once at boot; restart to change). Off means the routes answer 404.
- The tables exist either way: they are created by migration `0040_cerebo_module` in their own Postgres schema `cerebo` (`cerebo/schema.ts`, `pgSchema("cerebo")`), so a migration run always creates them.
- Only `app.ts` imports Cerebo (`lib/nextcloud.ts` just defines `cereboRequest`, with its own circuit breaker). It reuses `clients` (FK, no delete cascade: clients are archived), `adminCrudPreHandler`, `parseBody`, `errors` and the shared service account.

## Routes (`routes.ts`)
All admin JWT with `adminCrudPreHandler`, then `requireAdminIdentity` (`context.ts`): a token without a string `sub` gets 403, because every write must be attributable. `getActor` builds the `ActorContext` (admin `sub`, request id) that every write service takes.
- `GET /nextcloud/status`; `GET|POST /clients/:clientId/projects`; `GET|POST /clients/:clientId/links`; `GET|PATCH /projects/:id`; `POST /projects/:id/milestones`; `PATCH /milestones/:id`; `DELETE /links/:id` (204); `GET /audit` (filters `clientId`, `entityType`, `entityId`).
- `GET /projects/:id` adds live Deck progress per `deck_board` link, at most 3 boards at a time (`DECK_CONCURRENCY`). Deck failures degrade per board (`status: not_configured | unavailable`) and never fail the request.

## Data rules
- Tables in `cerebo.*`: `projects`, `milestones`, `resource_links`, `audit_events`. Statuses, link kinds and audit enums are in `schema.ts` and enforced by CHECK constraints.
- Every row carries `client_id`, and references between Cerebo rows are composite `(client_id, id)` foreign keys, so the database refuses cross-client links even if a query forgets the filter. Services also check inside the write transaction (`services/shared.ts`); a project of another client reads as 404.
- `resource_links` is unique on (client, kind, external id): a duplicate is a conflict. Link `url` must be HTTPS. `milestones.stripe_invoice_id` must look like `in_...` and has no FK and no Stripe call.
- Each create, update and delete writes an `audit_events` row in the same transaction (`writeAudit`); a patch that changes nothing writes none (`diffFields`).

## Nextcloud (`cerebo/nextcloud.ts`)
Read-only: Deck board stacks and the server status, through the shared service account. Board ids must be numeric before any call. Without credentials or with a non-HTTPS base URL it reports `not_configured` or `unavailable` instead of throwing. A failing Deck must not block admin login, which is why the breaker is separate.

## Tests
`backend/src/__tests__/integration/cerebo.test.ts` (real Postgres plus a fake Nextcloud): flag off is 404, auth and identity, client isolation at app and database level, audit, Deck concurrency and breaker isolation. Run per [testing-backend.md](testing-backend.md).
