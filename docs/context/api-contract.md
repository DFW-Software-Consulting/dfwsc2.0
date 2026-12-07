# API contract (externally consumed surface)

Contract sources: [API_DOCS.md](../../API_DOCS.md) (client route and error reference), [CLIENT_INTEGRATION.md](../../CLIENT_INTEGRATION.md) (integrator guide incl. invoicing error reference), [docs/BACKEND.md](../BACKEND.md) section 7 (admin and webhook routes). Auth rules: [auth-security.md](auth-security.md). Stripe behaviour: [stripe-integrations.md](stripe-integrations.md).

## Callers
- Client integrators: `X-Api-Key`, server to server. Routes: `POST /payments/create`, `GET /payments/session/:sessionId` (optional key), `/connect/onboarding-link`, `/connect/account`, `/connect/dashboard-link`, API key regeneration, `POST /contact`, `GET /health`, and invoicing (`/customers`, `/invoices`) only with `CONNECT_INVOICING=true` plus a per-client opt-in.
- Admin UI (`front/src/api/*.js`): admin JWT; `/clients`, `/groups`, `/products`, `/tax-rates`, `/settings`, `/reports/payments`, onboarding routes. Not documented for integrators in API_DOCS.md.
- Webhooks: Stripe (`/webhooks/stripe`, `/webhooks/stripe-billing`, signed, raw body) and Nextcloud (`/webhooks/nextcloud/*`, bearer secret). Operations: `/metrics` (under `/api/v1`), `/app-config.js` (no prefix, serves the web front end).

## Conventions (verify in `app.ts`, `lib/errors.ts`, `lib/rate-limit.ts`)
- Every route is under `/api/v1` except `/app-config.js` and Swagger. There is no v2; a breaking change today would need a new prefix, not a silent change. Swagger UI at `/docs` exists only when `ENABLE_SWAGGER` is exactly `true`; the OpenAPI document is not a maintained contract, the markdown guides are. (The comment above the Swagger block in `app.ts` says it is on by default; the code and guides say off.)
- Error shape: `{ error, code, requestId }` for `AppError` and mapped Stripe errors; auth failures and `parseBody` errors have only `{ error }`; Fastify schema validation errors add `requestId`. Callers branch on `code`, else on status. 404 for unknown paths is `{ error: "Not Found" }`. Gated routes (flag or secret unset) are 404.
- The app's own limiters send `{ error: "Too Many Requests", code: "RATE_LIMITED" }` with `Retry-After` in whole seconds, at least 1. A Stripe 429 is mapped by `mapStripeError` (`lib/stripe-errors.ts`) only where the call site passes a `rateLimited` body (Connect client, invoicing shared helpers, `routes/payments.ts`): that body, `Retry-After: 2`. Stripe busy is 503 `STRIPE_BUSY` with `Retry-After: 5`. A circuit-open 503 has no `Retry-After` and carries `STRIPE_CIRCUIT_OPEN` only where the route supplies that body (payments, invoicing and the Connect routes; the Connect routes use a different message); the admin products routes and the Stripe webhook route send `{ error }` with no code.
- Stable codes in use: `NOT_FOUND`, `BAD_REQUEST`, `UNAUTHORIZED`, `FORBIDDEN`, `CONFLICT`, `SERVICE_UNAVAILABLE`, `INTERNAL_ERROR`, `INVALID_REQUEST`, `CARD_DECLINED`, `ACCOUNT_NOT_CONNECTED`, `CARD_PAYMENTS_NOT_ACTIVE`, `IDEMPOTENCY_KEY_REUSED`, `IDEMPOTENCY_KEY_IN_USE`, `REDIRECT_URL_NOT_ALLOWED`, `REDIRECT_ORIGINS_NOT_CONFIGURED`, `ONBOARDING_INCOMPLETE`, `LEDGER_PERSISTENCE_FAILED`, `STRIPE_FAILED`, `EMAIL_DELIVERY_FAILED`, `INVOICING_NOT_ENABLED`, `RATE_LIMITED`, `STRIPE_BUSY`, `STRIPE_CIRCUIT_OPEN` and the invoicing set in CLIENT_INTEGRATION.md.
- `Idempotency-Key` is required (400 without it) on `POST /payments/create` for API-key and admin callers (`requireIdempotencyKey` in `routes/payments.ts`), and keys are scoped per client. Invoice creation also uses the header.
- Amounts are integer cents. Every response carries `X-Request-Id`; a valid inbound one is reused. CORS allows only the origins in `FRONTEND_ORIGIN`.

## Breaking changes
Treat as breaking: removing or renaming a route, field or `code`; changing a status for an existing outcome; making an optional header or field required; changing the idempotency or retry meaning; tightening a rate limit below what the docs state; turning a permanent error into a retryable one or the reverse.
Additive and fine: new optional fields, new codes on new failure paths, new gated routes.

## When the contract changes
1. Update `API_DOCS.md` (routes, codes, limits) and `CLIENT_INTEGRATION.md` (flow, error reference). The integrator guide is copied by hand to an external wiki; CI does not do it.
2. Update the route's integration test in `backend/src/__tests__/integration/` (see [testing-backend.md](testing-backend.md)) and the admin UI wrapper in `front/src/api/` if the admin shape changed.
3. Rate limit values live in `lib/constants.ts`; keep the API_DOCS table and BACKEND.md section 4 in step.
No test or CI job compares the markdown with the code (none references these files), so drift is caught only by review.
