# DFWSC Payment Portal API reference

This is the route and authentication reference for the current Fastify API. Detailed behavior, validation, rate limits, retries, and failure handling live in [docs/BACKEND.md](./docs/BACKEND.md). Integration examples for client applications live in [CLIENT_INTEGRATION.md](./CLIENT_INTEGRATION.md).

## Base URLs

- Local API: `http://localhost:4242`
- Local API v1: `http://localhost:4242/api/v1`
- Production API v1: `https://api.dfwsc.com/api/v1`

All application routes below are relative to `/api/v1` unless explicitly marked as root routes.

## Authentication

### Admin JWT

Authenticate with `POST /auth/login`, then send:

```http
Authorization: Bearer <jwt>
```

Admin credentials are verified against Nextcloud. There are no local admin accounts. Allowed users must belong to one of `ADMIN_NEXTCLOUD_GROUPS`.

### Client API key

Send:

```http
X-Api-Key: <client-api-key>
```

The key belongs to one active client. Client-facing routes always operate on that client; callers cannot select another connected account.

### Idempotency key

Payment creation, customer creation, invoice creation, and invoice sending require:

```http
Idempotency-Key: <unique-key-for-this-operation>
```

Store a key with the local operation and reuse it when retrying an uncertain result. Use a new key for a new operation or a changed request.

### Webhook authentication

- Stripe endpoints require `Stripe-Signature` and their endpoint-specific signing secret.
- Nextcloud webhook endpoints require `Authorization: Bearer <configured-webhook-secret>`.
- `/metrics` requires `Authorization: Bearer <METRICS_TOKEN>`.

## Response conventions

Successful responses are JSON except redirects, `204` responses, `/metrics`, and the JavaScript runtime config.

Application errors normally use:

```json
{
  "error": "Human-readable message",
  "code": "OPTIONAL_MACHINE_CODE",
  "requestId": "request-correlation-id"
}
```

Validation errors are `400`; authentication failures are `401`; authorization failures are `403`; unknown or intentionally disabled resources are `404`; state and idempotency conflicts are generally `409`; rate limits are `429`; unavailable dependencies are `502` or `503`.

## Core route inventory

### Root routes

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/app-config.js` | Public | JavaScript runtime API configuration |
| GET | `/docs` | Public when enabled | Swagger UI; registered only with `ENABLE_SWAGGER=true` |

### Health, auth, contact, and metrics

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/health` | Public | API and database health |
| POST | `/auth/login` | Public, rate-limited | Verify Nextcloud credentials and issue admin JWT |
| POST | `/contact` | Public, rate-limited | Submit the website contact form |
| GET | `/metrics` | Metrics bearer token | Prometheus metrics; returns 404 when `METRICS_TOKEN` is unset |

### Client and group administration

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/clients` | Admin JWT | Paginated client list; requires `workspace=client_portal` |
| GET | `/clients/:id` | Admin JWT | Client detail; requires `workspace=client_portal` |
| PATCH | `/clients/:id` | Admin JWT | Update profile, fee, redirect, status, Connect, or invoicing settings |
| DELETE | `/clients/:id` | Admin JWT | Archive a client |
| GET | `/groups` | Admin JWT | Paginated group list; requires `workspace=client_portal` |
| POST | `/groups` | Admin JWT | Create a group |
| PATCH | `/groups/:id` | Admin JWT | Update a group |
| DELETE | `/groups/:id` | Admin JWT | Delete a group |

### Stripe Connect onboarding

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/accounts` | Admin JWT | Create an Express account, client, and onboarding token without email |
| POST | `/onboard-client/initiate` | Admin JWT | Create the client and account, then email onboarding and API-key links |
| POST | `/onboard-client/resend` | Admin JWT | Revoke active onboarding tokens and email a new link |
| POST | `/onboard-client` | Public token, rate-limited | Exchange an onboarding token for a Stripe Account Link |
| GET | `/connect/refresh` | Public state, rate-limited | Replace an expired Stripe Account Link |
| GET | `/connect/callback` | Public state, rate-limited | Validate the 24-hour, single-use state and reconcile account readiness |
| POST | `/connect/onboarding-link` | API key | Create an onboarding link for the authenticated client's account |
| GET | `/connect/account` | API key | Read the authenticated client's account readiness |
| POST | `/connect/dashboard-link` | API key | Create an Express Dashboard login link |

### API-key recovery

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/api-key/regenerate-request` | Public, rate-limited | Send a generic response and, for a matching active client, email a token |
| POST | `/api-key/regenerate-request/admin` | Admin JWT | Email a regeneration token for a selected client |
| POST | `/api-key/regenerate` | Public token, rate-limited | Consume a token and return the new API key once |

### Checkout payments and reports

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/payments/create` | API key or Admin JWT + idempotency key | Create a connected-account Checkout Session |
| GET | `/payments/session/:sessionId` | Public or API key | Read payer-safe payment status from the ledger |
| GET | `/reports/payments` | Admin JWT | List PaymentIntents for a client or group |

`POST /payments/create` requires `lineItems`. It derives the amount from those lines, applies the configured fee, writes the payment ledger before responding, and returns:

```json
{
  "url": "https://checkout.stripe.com/...",
  "sessionId": "cs_test_..."
}
```

Fulfil an order only after `/payments/session/:sessionId` returns `status: "paid"` and the returned amount and currency match the order. See [CLIENT_INTEGRATION.md](./CLIENT_INTEGRATION.md).

### Products, tax rates, and settings

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/products?clientId=...` | Admin JWT | List active products on a connected account |
| POST | `/products` | Admin JWT | Create a product and default price on a connected account |
| GET | `/tax-rates?clientId=...` | Admin JWT | List active tax rates on a connected account |
| GET | `/settings` | Admin JWT | Read global fee, company, and contact settings |
| PATCH | `/settings/:key` | Admin JWT | Update an allowlisted setting |

Allowed setting keys are `default_fee_cents`, `default_fee_percent`, `company_name`, and `contact_email`.

## Optional connected-account invoicing

These routes exist only when `CONNECT_INVOICING=true`. Each client must also have `invoicingEnabled: true`. They use the API key's own connected account.

### Customers

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/customers` | API key + idempotency key | Create a connected-account customer |
| GET | `/customers?externalRef=...` | API key | Find one customer by the caller's opaque reference |
| GET | `/customers/:id` | API key | Read one sanitized customer |
| PATCH | `/customers/:id` | API key | Update email, name, or phone |

There is no customer delete endpoint.

### Invoices

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/invoices` | API key + idempotency key | Create a draft `send_invoice` invoice |
| GET | `/invoices` | API key | Cursor-paginated invoice list |
| GET | `/invoices/:id` | API key | Read one invoice and reconcile stale nonterminal state |
| POST | `/invoices/:id/finalize` | API key | Finalize a draft |
| POST | `/invoices/:id/send` | API key + idempotency key | Email an open invoice, up to three sends |
| POST | `/invoices/:id/void` | API key | Void an open or uncollectible invoice |
| DELETE | `/invoices/:id` | API key | Delete a draft invoice |

The full bodies, lifecycle rules, amount caps, cursor format, idempotency recovery, and error codes are documented in [docs/BACKEND.md](./docs/BACKEND.md#connected-account-invoicing-invoices). End-to-end examples are in [CLIENT_INTEGRATION.md](./CLIENT_INTEGRATION.md).

## Webhooks

| Method | Path | Auth | Purpose |
|---|---|---|---|
| POST | `/webhooks/stripe` | Connect Stripe signature | Connected-account Checkout, account, and invoice events |
| POST | `/webhooks/stripe-billing` | Platform Stripe signature | DFWSC platform billing events; 404 when unconfigured |
| POST | `/webhooks/nextcloud/client-onboarding` | Nextcloud bearer secret | Queue client-onboarding synchronization |
| POST | `/webhooks/nextcloud/sales-lead` | Nextcloud bearer secret | Queue sales-lead synchronization |
| POST | `/webhooks/nextcloud/billing-request` | Nextcloud bearer secret | Queue invoice-form synchronization |

The two Stripe endpoints use different dashboard endpoints and signing secrets. See [docs/STRIPE.md](./docs/STRIPE.md) before changing subscriptions.

## Optional Cerebo routes

These admin-only routes are registered under `/api/v1/cerebo` only when `CEREBO_ENABLED=true`:

| Method | Path | Purpose |
|---|---|---|
| GET | `/nextcloud/status` | Nextcloud dependency status |
| GET | `/clients/:clientId/projects` | Paginated project list |
| POST | `/clients/:clientId/projects` | Create a project |
| GET | `/clients/:clientId/links` | List client resource links |
| POST | `/clients/:clientId/links` | Create a resource link |
| GET | `/projects/:id` | Project detail, milestones, links, and Deck summary |
| PATCH | `/projects/:id` | Update a project |
| POST | `/projects/:id/milestones` | Create a milestone |
| PATCH | `/milestones/:id` | Update a milestone |
| DELETE | `/links/:id` | Delete a resource link |
| GET | `/audit` | Paginated audit events |

## Rate limits and retries

Routes have endpoint-specific limits. Redis provides shared limits when `REDIS_URL` is configured; otherwise limits are per API process. A `429` response includes retry guidance where applicable.

For retryable `429` or `503` responses:

1. Honor `Retry-After` when present.
2. Add bounded random jitter.
3. Retry payment, customer, invoice-create, and invoice-send writes with the same idempotency key and unchanged body.
4. Do not retry permanent `400`, `401`, `403`, or most `409` responses without correcting the request.

## Sources of truth

- Route registration: `backend/src/app.ts`
- Route handlers: `backend/src/routes/`, `backend/src/cerebo/routes.ts`
- Limits and timeouts: `backend/src/lib/constants.ts`
- Environment validation: `backend/src/lib/env.ts`
- Detailed backend contracts: [docs/BACKEND.md](./docs/BACKEND.md)
- Stripe behavior: [docs/STRIPE.md](./docs/STRIPE.md)
