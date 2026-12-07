# Error log
Entries go newest first.

## Contact sync integration test sees null baseline state (flaky)
- Signature: `contact-stripe-sync.test.ts` ("an onboarding write racing a sync cycle", "onboarding rewrite windows") fails with `expected null to be '<hash>'` or `expected null to be an instance of Date`; 6 of 20 runs on a fast tmpfs database.
- Cause: `resetCardBaseline` stamps `baseline_reset_at = now()` at microseconds, but the cycle read its start through the pg driver as a JS `Date` (milliseconds). A reset finished just before the cycle, inside the same millisecond, made the truncated start earlier than the reset, so the cycle's own baseline write (`notResetSince`) was refused. The push check compared two ms `Date`s, so a reset just after the start, in the same millisecond, was not blocked either. Captured: reset `.876045`, start `.876865`, `reset <= start` true in SQL but false against the Date `.876`.
- Fix: the cycle start is read as `now()::text` and compared in SQL with `::timestamptz` (`notResetSince` and a `resetAfterStart` SQL expression selected in the fresh per-candidate read before the push in `pushCandidates`). Tests: "a reset against the cycle start, below the millisecond".
- Known leftovers: `outcome.baselined` and `outcome.pushed` still count a write that `notResetSince` refused; a reset statement that began before the cycle's `now()` but committed after it is still not ordered (needs a transaction-level fix).
- Date: 2026-12-07

## Docker stack is not running (pre-push hook)
- Cause: the pre-push hook runs coverage inside the dev `api` container of the current directory; Compose names a project after its directory, so a stack started in another checkout or worktree is not found.
- Fix: run `make up` from the worktree being pushed, or push with `SKIP_DOCKER_TESTS=1` after running the tests another way.
- Date: 2026-11-07

## Auth rate-limit tests fail locally
- Cause: a gitignored `backend/.env` is loaded during tests and leaks variables (for example `REDIS_URL`, `TRUST_PROXY`) that `vitest.config.ts` does not pin.
- Fix: delete or rename `backend/.env`; use the root `.env` for local development.
- Date: 2026-11-07

## Production API ignores METRICS_TOKEN / TRUST_PROXY / DB_POOL_MAX settings
- Cause: the production compose file did not forward these runtime variables to the `api` container.
- Fix: forward them in `docker-compose.prod.yml` (commit fb90c94); do the same for any new runtime variable.
- Date: 2026-11-07
