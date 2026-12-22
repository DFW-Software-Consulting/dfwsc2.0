# Backend tests

Commands, hooks and CI: [dev-workflow.md](dev-workflow.md). Failure history: [errors.md](errors.md). Config: `backend/vitest.config.ts` (Vitest, v8 coverage).

## Layout (`backend/src/__tests__/`)
- Top level: `app.test.ts` and `app-extra.test.ts` run the real app against an in-memory DB mock (`helpers/mock-factories.ts`: `createAppDbMock`, `createStripeMock`, `createNodemailerMock`; `helpers/seed.ts` seeds clients, groups, tokens). Also env and proxy checks: `env-*.test.ts`, `trust-proxy.test.ts`, `client-ip.test.ts`.
- `integration/`: real Postgres through `db` from `db/client`, `buildServer()` plus `app.inject`. One file per route or worker (for example `sales-lead-webhook.test.ts`, `payments-checkout.test.ts`).
- `lib/`: unit tests for one module, usually with `vi.mock("../../db/client", ...)` (for example `require-api-key.test.ts`). `log-source-guard.test.ts` fails when a logger call receives a raw error object; use `lib/safe-error-log.ts`.
- `helpers/`: `env.ts` (`ensureBaseEnv` for integration, `setTestEnv` for mocked unit tests), `auth.ts` (`makeAdminToken`), `constants.ts`, `log-capture.ts` (planted secrets that must never appear in logs), fixtures and the fakes below.

## Fakes
- Nextcloud: in-memory classes installed with `vi.stubGlobal("fetch", vi.fn(fake.fetch))` and removed with `vi.unstubAllGlobals()`: `fake-nextcloud.ts` (sales lead), `fake-nextcloud-onboarding.ts`, `fake-nextcloud-billing-requests.ts`, `fake-nextcloud-tables.ts` (mirrors), `fake-nextcloud-login.ts` (admin login). Each file's header lists the APIs it covers.
- Database: the in-memory fake (`createAppDbMock`) accepts `.for()` but does not simulate row locks; lock behaviour is covered with real Postgres in `integration/ledger-update-concurrency.test.ts`.
- Stripe: most integration files `vi.mock("../../lib/stripe", ...)` with spies. The `fake-stripe-*.ts` helpers record every call and throw on a method the feature may not use, and simulate idempotency keys; the connect-invoicing one records `stripeAccount` per call so a test can assert every call carried it.
- Nothing in the suite needs real Stripe, Nextcloud or Redis. `lib/rate-limit-redis-live.test.ts` registers only when `RATE_LIMIT_TEST_REDIS_URL` is set (CI has no Redis).

## Environment and DB
- Test files run in parallel, each worker (pool id) on its own database `<name>_vitest_w<n>`, made from the one in `DATABASE_URL` by `helpers/parallel/global-setup.ts` and dropped at teardown. Cleanup drops only databases carrying the harness's `COMMENT ON DATABASE` mark; the one other drop is of a database the setup has just created and could not mark. `helpers/parallel/setup-worker-database.ts` rewrites `DATABASE_URL` before the test file is imported. Files stay isolated (`isolate` default); `--no-isolate` breaks hundreds of tests. Timeouts 30 s.
- Worker count (`helpers/parallel/resources.ts`, `plan.ts`): CPUs, limited by memory, capped by `MAX_TEST_WORKERS`. The memory bound counts shares of `WORKER_MEMORY_BYTES` and keeps one for the main test process and one for whatever else shares the limit (the dev server in the dev container), so under four shares (1280 MiB) a run is serial. `TEST_WORKERS` overrides; `1` is the serial run on the original database. `TEST_WORKERS` is limited to `MAX_REQUESTED_WORKERS`. Serial, with a message: one worker's worth of resources, no `CREATEDB`, Postgres unreachable, another run holding the advisory lock, an unsupported URL or database name, or an unmarked worker-named database. Harness unit tests: `lib/parallel-plan.test.ts`, `lib/parallel-global-setup.test.ts`, `lib/parallel-create-database.test.ts`.
- The dev `api` container gets 4 CPUs (`docker-compose.dev.yml`, `API_DEV_CPUS`); 2 GB carries 4 workers beside the dev server, so more CPUs add no workers without more memory.
- If `COMMENT ON DATABASE` fails after `CREATE DATABASE` succeeded, the setup drops the database it just created (`helpers/parallel/create-database.ts`, test `lib/parallel-create-database.test.ts`). One can still be left unmarked if (1) the admin connection is lost, so the drop cannot run either, (2) the answer to `CREATE DATABASE` is lost although the server created it, (3) the run is killed between the create and the mark, or (4) the drop itself fails while the connection is alive (a server-side error), in which case the run prints one line on stderr naming the database. Later runs then fall back to serial and name it; dropping that database by hand restores parallel runs.
- `integration/parallel-guard.test.ts` fails if the run is serial when more workers were requested and possible.
- A test may only share state through its database. A fixed port, file path, Redis key or other cluster-wide object (a role, a fixed database name) would collide between workers.
- `vitest.config.ts` pins `NODE_ENV=test`, Stripe, JWT, SMTP and `FRONTEND_ORIGIN` values; `DATABASE_URL` comes from the shell and must point at a migrated Postgres (CI migrates first; locally use the dev stack). A gitignored `backend/.env` leaks unpinned variables (see errors.md).
- Integration tests delete their own rows in `beforeEach`/`afterEach` (`db.delete(table)`); module state is reset with exported helpers such as `hitBuckets.clear()`, `resetNextcloudBreakerForTests()`, `reset*SyncStateForTests()`.
- Coverage thresholds (`make coverage`, pre-push): statements 87, branches 79, functions 82, lines 87. Entry points `index.ts` and `server.ts` are excluded.
- One file: `npx vitest run <file>` inside the `api` container (command in dev-workflow.md).

## Idle budgets
- `integration/idle-budget-mirrors.test.ts` caps HTTP requests and SQL statements per idle cycle (portal mirror, billing refresh plus mirror, write-back) and asserts each still writes when there is work. A new query or call on the idle path fails it; the failure message lists them.
- `helpers/idle-budget.ts` does the counting (`stubCountedFetch`, `measureIdle`, `checkIdleBudget`). `measureIdle` throws unless each counter first sees one known call (the fake receives one request for `/probe`). `IDLE_BUDGET_REPORT=1 npx vitest run <file>` prints one JSON line per worker and asserts nothing, for before/after comparison.
- A mirror test that expects an idle cycle to read Nextcloud (for example a hand-deleted column) must call `reset*StateForTests()` first.

## Patterns to copy
- New route: copy a near neighbour in `integration/`. `ensureBaseEnv()`, `app = await buildServer()` in `beforeAll`, `app.close()` in `afterAll`, `app.inject`. Admin routes send `Authorization: Bearer ${makeAdminToken()}`; client routes send a seeded key. Add a rejected case (401/403/400) next to each success.
- New worker: copy `sales-lead-webhook.test.ts` or `billing-request-sync.test.ts`. Run one cycle directly (`run...Cycle({ logger, env })`) with an env built by the fake's helper, and assert state in Postgres and in the fake. Use a long poll interval so only explicit cycles run.
- `buildServer({ logStream })` captures log lines. `resetCircuitBreakersForTests` and `resetStripeConcurrencyForTests` (`lib/circuit-breakers.ts`) reset shared state between tests.
- Assert that logs and responses never contain planted secrets via `helpers/log-capture.ts`.

## Known flaky or order-sensitive
- `integration/contact-stripe-sync.test.ts` baseline-state failures (fixed 2026-12-07, leftovers listed in errors.md).
- Auth rate-limit tests fail when `backend/.env` exists; rate limit and breaker state leak between files unless reset in `beforeEach`.
- `helpers/auth.ts` has a stale comment about a DB-backed `sub` lookup; `requireAdminJwt` makes no DB call.
