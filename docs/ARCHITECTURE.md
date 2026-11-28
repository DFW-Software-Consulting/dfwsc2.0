# System Architecture - DFWSC Payment Portal

This document outlines the architectural design and technical foundations of the DFWSC Payment Portal.

## 1. High-Level Overview
The DFWSC Payment Portal is a platform for DFW Software Consulting to manage client payments via **Stripe Connect**. It allows admins to onboard clients into Stripe Express accounts, process one-time payments, and manage client billing configuration. The same app also serves the DFWSC public-facing marketing site (home, pricing, team, and privacy pages).

## 2. Tech Stack
- **Frontend:** React 18, Vite, React Router 7, TanStack Query v5, TailwindCSS v4.
- **Backend:** Node.js 22, Fastify 5, TypeScript.
- **Database:** PostgreSQL 17, Drizzle ORM.
- **Integrations:** Stripe Connect (Express), Nodemailer (SMTP), Nextcloud (optional New Lead and client onboarding automations).
- **Environment:** Docker (multi-stage builds), Nginx (reverse proxy for frontend).

## 3. Specialized Documentation
- [BACKEND.md](./BACKEND.md) — API, Auth, Flows, and Logic.
- [DATABASE.md](./DATABASE.md) — Schema, Drizzle, and Migrations.
- [STRIPE.md](./STRIPE.md) — Connect, Webhooks, and Payments.
- [STYLES.md](./STYLES.md) — Tailwind v4, Theme, and UI Patterns.
- [COOLIFY_DEPLOYMENT.md](./COOLIFY_DEPLOYMENT.md) — Production deployment on Coolify.

## 4. Key Architectural Flows

### Payment Flow (Stripe Connect)
```mermaid
sequenceDiagram
    participant C as Client App
    participant A as API (Backend)
    participant S as Stripe

    C->>A: POST /api/v1/payments/create (API Key or Admin JWT)
    A->>A: Resolve Platform Fee (6-level chain + env fallback)
    A->>S: Create Checkout Session
    S-->>A: Session URL + ID
    A-->>C: url + sessionId
    C->>S: Complete Payment
    C->>A: GET /api/v1/payments/session/:sessionId (confirm status)
```

### Onboarding Flow
```mermaid
sequenceDiagram
    participant Admin
    participant A as API (Backend)
    participant DB as Database
    participant S as Stripe
    participant C as Client

    Admin->>A: POST /api/v1/onboard-client/initiate
    A->>S: Create Express Account (idempotency key acct-create-<clientId>)
    A->>DB: Create client (stripeAccountId + readiness) + tokens in one transaction
    A->>C: Send email with /onboard#token=...
    C->>A: POST /api/v1/onboard-client { token }
    A->>S: Create Account Link for the stored account
    S-->>C: Redirect to Stripe Onboarding
    C->>S: Completes Onboarding
    S->>A: Redirect to /api/v1/connect/callback?client_id=...&state=...
    A->>DB: Reconcile readiness and mark token completed or in_progress
    A-->>C: Redirect to /onboarding-success
```

### Connected-account invoicing (optional)
Behind `CONNECT_INVOICING` and a per-client `invoicing_enabled` flag, an API-key client can invoice its own customers. The API makes direct Stripe calls on the client's connected account (customers, draft invoices, finalize, send, void, delete); Stripe emails the invoice and the customer pays on its hosted page. Postgres keeps ids, amounts and idempotency records (`connect_customers`, `connect_invoices`, `connect_invoice_sends`), and the Connect webhook plus a stale re-check on read keep statuses current. See [BACKEND.md](./BACKEND.md), [STRIPE.md](./STRIPE.md) and the integrator guide [CLIENT_INTEGRATION.md](../CLIENT_INTEGRATION.md).

## 5. Data Model (Drizzle/PostgreSQL)
- **`clients`**: Primary entity. `workspace` is always `"client_portal"`. Active lifecycle values are `active`, `inactive`, `pending`, and `failed`; deletion archives a row as `archived`.
- **`client_groups`**: Shared fee/URL configuration for multiple clients.
- **`onboarding_tokens`**: Lifecycle management for Stripe Connect onboarding. Statuses: `pending`, `in_progress`, `completed`, `revoked`.
- **`webhook_events`**: Idempotency log for Stripe webhooks.
- **`admins`**: Legacy, no longer used (admin login is checked against Nextcloud); to be dropped.
- **`settings`**: Key-value store for system-wide configuration (e.g., `company_name`).
- **`sales_lead_submissions`** / **`sales_lead_sync_state`**: Progress and baseline of the Nextcloud New Lead automation (off unless `SALES_AUTOMATION_ENABLED=true`; see [BACKEND.md](./BACKEND.md) §9).
- **`client_onboarding_submissions`** / **`client_onboarding_sync_state`**: Progress and baseline of the Nextcloud client onboarding (off unless `CLIENT_ONBOARDING_ENABLED=true`; see [BACKEND.md](./BACKEND.md) §10).

## 6. Security & Authentication
- **Admin Access:** JWT Bearer token obtained from `POST /api/v1/auth/login`.
- **Client Access:** `X-Api-Key` header — `apiKeyLookup` (SHA256) for fast DB lookup + `apiKeyHash` (bcrypt) for verification.
- **CSRF Protection:** State-based validation for Connect callbacks (32-byte random token, 24-hour expiry).
- **Rate Limiting:** Redis-backed sliding window per IP (checkout creation uses a token bucket per Stripe account) when `REDIS_URL` is set; otherwise falls back to per-process in-memory buckets (logs a one-time startup warning, since limits are then multiplied by replica count under horizontal scaling).

## 7. Architectural Rules
- **Layered Architecture:**
  - **Routes (`src/routes/`)**: Controller layer — HTTP validation and response shaping.
  - **Lib (`src/lib/`)**: Service layer — business logic, Stripe integrations, utilities.
  - **DB (`src/db/`)**: Data layer — PostgreSQL schema via Drizzle ORM.

## 8. Styling & UI Patterns
The project uses a dual light/dark theme with a blue primary accent and bronze/sand editorial accents.

- **Framework:** TailwindCSS v4 (`@import "tailwindcss"` + `@theme` block in `index.css`).
- **Theming:** CSS custom properties on `:root` (light) and `.dark` — including `--bg-main`, `--bg-surface`, `--bg-card`, `--text-main`, `--text-muted`, `--accent`, and `--link`.
- **Brand Colors:** `brand-50` through `brand-700` (primary: `brand-500` = `#2c6daf`).
- **Glassmorphism:** `.glass` and `.glass-dark` utility classes for blurred translucent surfaces.

## 9. Development & Tooling
- **Setup and commands:** See [DEVELOPMENT.md](./DEVELOPMENT.md).
- **Linting/Formatting:** Biome.
- **Testing:** Vitest (backend integration tests); React Testing Library (frontend).
- **Migrations:** Drizzle-kit (`npm run db:generate` / `npm run db:migrate`).
- **Swagger:** Enabled when `ENABLE_SWAGGER=true` (dev only). UI available at `/docs`.
