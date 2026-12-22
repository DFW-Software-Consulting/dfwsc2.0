# Nextcloud automations

Overview and Stripe side: [stripe-integrations.md](stripe-integrations.md). Rollout and disable steps per flag: [docs/BACKEND.md](../BACKEND.md); env names: [docs/ENVIRONMENT.md](../ENVIRONMENT.md). Admin login also uses Nextcloud: [auth-security.md](auth-security.md).

## Workers (all started in `index.ts`, all off unless the flag is `true`)
| Piece | Flag | Direction and owner of state |
|---|---|---|
| Sales lead (`lib/sales-lead-sync.ts`) | `SALES_AUTOMATION_ENABLED` | Form submission to pipeline row, contact card, lead folder. Forms is the queue; progress in `sales_lead_submissions`. |
| Client onboarding (`lib/client-onboarding-sync.ts`) | `CLIENT_ONBOARDING_ENABLED` | Form to client folder, card, Client Projects row (next CP-### code), Collectives page, lead set to Won. Optional billing Customer (`CLIENT_ONBOARDING_BILLING_CUSTOMER`) and Teams (`CLIENT_ONBOARDING_PROJECT_TEAMS`). |
| Billing requests (`lib/billing-request-sync.ts`) | `BILLING_REQUESTS_ENABLED` | Form to one-off Stripe invoice or Subscription Schedule on the platform account; result row in a read-only "Billing Requests" table. |
| Contact to Stripe (`lib/contact-stripe-sync.ts`) | `CONTACT_STRIPE_SYNC` | Card edits push to the billing Stripe Customer. Nextcloud wins; nothing writes back. Only `dfwsc-client-*` cards. |
| Portal mirror (`lib/portal-mirror-sync.ts`) | `PORTAL_MIRROR` | `clients` rows to a read-only table. Postgres is the source of truth; Nextcloud edits are overwritten. |
| Billing mirror (`lib/billing-mirror-sync.ts`) | `BILLING_MIRROR` | `billing_customers` and `billing_snapshots` to a read-only table. Stripe is only read. |
| Stripe id write-back (`lib/stripe-id-writeback-sync.ts`) | `STRIPE_ID_WRITEBACK` (+ `_DRY_RUN`) | Customer id from `billing_customers` onto the Projects row and card. DB wins; a daily verify pass reverts hand edits. |
| Website lead (`lib/website-lead.ts`, `routes/contact.ts`) | same gate as sales lead | `POST /contact` sends mail and submits the New Lead form in parallel; either succeeding returns 201. Honeypot `_hp` and an hourly in-memory lead cap. |

The seven worker flags compare the trimmed value to `true`; `ENABLE_SWAGGER`, `CONNECT_INVOICING` and `CEREBO_ENABLED` are compared raw. A bad config is logged and that worker stays off; it never stops the API from serving.
Webhook secrets must be at least 32 characters. `STRIPE_ID_WRITEBACK_DRY_RUN` unset or blank means live; an unrecognised value means dry run.

## Shared machinery
- `lib/nextcloud.ts`: service account from `NEXTCLOUD_BASE_URL` (https only), `NEXTCLOUD_USERNAME`, `NEXTCLOUD_APP_PASSWORD`. Every call has a fixed `label`; errors never carry paths or URLs. Separate circuit breakers for general calls, portal mirror, billing mirror and Cerebo, so one outage does not pause the others. 4xx other than 401 do not count toward a breaker.
- `lib/cycle-poller.ts` (onboarding, billing requests, contact sync) and `lib/coalesced-runner.ts` (sales lead, mirrors, write-back): one cycle at a time plus one queued. `kickJob(name)` lets write sites (client create or status change, key regeneration, payments, Stripe webhooks, billing customer link) start a cycle without importing the job; a busy result is retried once. The timer is the safety net.
- `lib/idle-backoff.ts`: the sales lead, onboarding and billing requests pollers skip timer ticks while idle (cap `NEXTCLOUD_FORMS_IDLE_MAX_INTERVAL_MS`, only with that form's webhook secret). The contact sync runs every tick. Runners pass a reason (`boot`, `timer`, `webhook`, `kick`); only `timer` is ever skipped. A skipped tick still runs one DB probe (a pending row), so new DB-only work must be added to that probe. A late submission found by the timer warns and suspends backoff until a webhook.
- `lib/mirror-table.ts`: table provisioning by title, read-only shares, advisory-locked cycle (`withMirrorLock`), per-row backoff, daily reconcile. Both mirrors reuse it.
- Idle ticks (portal mirror, billing refresh and mirror, Stripe id write-back) only read Postgres: a probe without the lock ends the cycle when nothing is due and no reconcile or verify pass is. For the portal mirror, a changed row stays due through a 5 minute overlap after the change, even once synced. About five further ticks at the default 60 s interval therefore still take the lock and read the table columns from Nextcloud, without writing an unchanged row there. Probe and real query share their predicates (`dirtyWhere`/`staleWhere`, `loadState`, `isDue`); change them together. All writes still happen under the lock after a re-read. An idle return must not call `authBackoff.succeeded()` or clear `lastLoggedProblem`.
- What an operator sees: a mirror column or table deleted by hand is repaired on the next write, the daily reconcile or a restart; a billing row edited or deleted by hand is restored at the daily reconcile or a restart (up to 24 h), or sooner when its data or check day changes; a Last Checked value changed by hand to another time on the same UTC day stays until the next day's first check (or another rewrite of the row); an idle mirror does not contact Nextcloud, so it notices an outage only when it has work.
- Billing "Last Checked" is a real check time that moves on the first successful check of each UTC day and whenever anything else in the row changes, so a refresh that stops without recording a failure is not visible through it for up to a day. Every comparison of a billing row's stored hash must use `billingRowHash`, not `contentHash`, and its reconcile `billingCellMatches`.
- `lib/nextcloud-contacts.ts`: CardDAV list/sync/update and vCard merge; a card changed under us raises `ContactChangedError`.
- `routes/nextcloud-webhooks.ts`: `/webhooks/nextcloud/{client-onboarding,billing-request,sales-lead}`. Bearer secret and rate limit run in `onRequest`; 404 when the job or secret is off, 401 on a wrong secret, 202 otherwise. The body is never read; a webhook only asks for a cycle and the Forms API is re-read. A lost webhook delays work (up to the idle cap below); one exception: a recurring billing request submitted shortly before its start date can then fail as `start_date_passed`.

## Idempotency and retries
- Form workers claim rows with a lease (10 min, `FOR UPDATE SKIP LOCKED`), save each step's output as it succeeds, resume at the first step without output, retry with backoff from 1 min up to 1 h, at most 10 attempts. Billing requests use Stripe idempotency keys and save ids as they appear.
- Existing submissions when a form is first seen are recorded as the baseline and skipped.
- Validation failures (wrong group, company mismatch, amount over cap) are final and never reach Stripe.
- Logs carry ids, statuses and error names only; never answers, names, emails, amounts or DAV paths.

## Tests
Workers are tested in `backend/src/__tests__/integration/` against in-memory fakes installed with `vi.stubGlobal("fetch", ...)`: `helpers/fake-nextcloud*.ts` and `helpers/fake-stripe-*.ts`. The Stripe fakes record every call and throw on any method not allowed (`billing-no-stripe-writes.test.ts` guards the mirror against Stripe writes). See [testing-backend.md](testing-backend.md).
