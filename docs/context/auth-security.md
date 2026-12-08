# Auth, rate limiting and request safety

Long guides: [docs/BACKEND.md](../BACKEND.md), [docs/ENVIRONMENT.md](../ENVIRONMENT.md). Route map: [app-architecture.md](app-architecture.md).

## API keys (client routes)
- Created in `lib/client-factory.ts` (256-bit random key) and in `lib/api-key-regeneration.ts`. The DB stores `api_key_lookup` (SHA-256, the index) and `api_key_hash` (bcrypt, 10 rounds); the raw key is only ever returned once.
- `requireApiKey` (`lib/auth.ts`) loads the active client by lookup, then bcrypt-verifies. Memory caches (60 s, 1000 entries): verified keys, keys with no active client, and one shared in-flight verification per key (10 s timeout). The row is re-read on every request, so deactivation and regeneration take effect at once.
- `routes/clients.ts` calls `forgetBadApiKey` when an admin changes a client's status; keep that call in any new path that reactivates a client.
- Regeneration: token is 32 random bytes, stored only as SHA-256, valid 15 min, single use (status `pending` to `completed` in the same transaction that swaps the key). Creating a token revokes older pending ones. The public self-service request has a 5 min cooldown (`createRegenerationTokenUnlessRecent`, locks the client row); revoke the token if the email fails so the cooldown does not block a retry. A regeneration kicks `portalMirror`.

## Admin (JWT)
- `POST /auth/login` (`routes/auth.ts`, `lib/admin-login.ts`): no local password. The user's Nextcloud credentials are checked against Nextcloud, then the user's groups (read with the service account) must include one of `ADMIN_NEXTCLOUD_GROUPS` (default `dfwsc-admins,managers`). Results: 401 bad credentials, 403 not in group, 503 Nextcloud unavailable/unconfigured. Passwords are never logged.
- Limits: per client IP (5 per 15 min) and a per-username failure limiter (10 distinct failures per 15 min). The username limiter is not an account lockout, by design: past its limit a wrong password gets 429 instead of 401, and a correct password still logs in, so wrong guesses against a username cannot lock its owner out. The per-IP limit is the cap on attempts. `auth-login.test.ts` pins this ("without blocking a valid login"); do not turn it into a lockout without a recovery path for a locked-out admin.
- `signJwt` signs HS256 with `JWT_SECRET`, claims `role: admin` and `sub` (Nextcloud user id), expiry `JWT_EXPIRY` (default 1h). `requireAdminJwt` verifies HS256 only and requires `role === "admin"`; there is no DB check, so a removed Nextcloud user keeps access until expiry.

## Who may call what
- Public: `/health` and `/app-config.js` (no rate limit; there is no global limiter). Rate limited: `/auth/login`, `/contact`, Connect callback/refresh and onboarding-token routes, `/api-key/regenerate-request` and `/api-key/regenerate` (all in `routes/connect.ts`; the token is the credential).
- `POST /api-key/regenerate-request` answers 200 with the same message whether or not the email matches an active client (no account enumeration); limit 5 per minute per IP.
- API key: `routes/connect-client.ts`, invoicing (`routes/connect-invoicing/shared.ts`, plus per-client `invoicingEnabled`), `POST /payments/create` (key or admin JWT via `requireClientOrAdmin`).
- Admin JWT: clients, groups, products, settings, `POST /accounts`, onboard-client initiate/resend, admin regeneration. Admin CRUD routes are rate limited per admin: `adminCrudPreHandler` (`lib/admin-crud.ts`), or `[requireAdminJwt, adminCrudRateLimit]` directly in `products.ts` and `settings.ts`.
- `GET /payments/session/:id` is anonymous (per-IP limit); sending `X-Api-Key` opts into key auth and failed keys are charged per IP by distinct key.
- Secret-guarded: Stripe webhooks (signature, raw body), Nextcloud webhooks (bearer secret, `isAuthorizedWebhook`, checked in `onRequest`, 404 when unconfigured), `/metrics` (`METRICS_TOKEN`, 404 when unset).

## Rate limiting and client IP
- `lib/rate-limit.ts`: sliding window, token bucket and a distinct-failure limiter. Redis (`REDIS_URL`) when set, in-memory per process otherwise and on any Redis error, where the in-memory limiter still enforces limits (logged at most every 30 s).
- `lib/client-ip.ts` yields the rate-limit key: IPv4, or the IPv6 /64. `CF-Connecting-IP` is trusted only when the peer is in the Cloudflare ranges (`CLOUDFLARE_IP_RANGES`, `none` disables). `request.ip` depends on `TRUST_PROXY` (`app.ts`; default private ranges, a bare number is treated as the default).

## Validation and errors
- `workspace` is only `client_portal` (`lib/workspace.ts`); admin payment creation needs `workspace` and `clientId`. Request bodies use zod via `parseBody` (`lib/validation.ts`), which answers 400 `{ error }`.
- Throw `errors.*` (`lib/errors.ts`) for `{ error, code, requestId }`; the handler in `app.ts` hides 5xx messages. Map Stripe failures with `mapStripeError` (`lib/stripe-errors.ts`).
- Log with `errorLogFields` / `transportErrorFields` (`lib/safe-error-log.ts`): identifiers only, never messages that can quote emails, URLs or query parameters.

## Rules not to break
- Never log or return API keys, hashes, tokens, passwords, JWTs or provider error text.
- Keep the lookup-plus-bcrypt pair and per-request row read; do not trust a cache for client status.
- A new route needs an explicit guard and a rate limit; compare secrets with timing-safe functions.
- Verify: `backend/src/__tests__/` auth, rate-limit, `client-ip.test.ts`, `trust-proxy.test.ts`. See [testing-backend.md](testing-backend.md).
