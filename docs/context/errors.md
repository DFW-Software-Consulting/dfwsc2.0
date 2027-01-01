# Error log

Entries go newest first.

## Docker front build is over a size budget that passed locally
- Signature: `Build check failed: initial transfer of / is 146129 bytes, over its budget of 146000` in `docker build -f front/Dockerfile front` (CI `build` job).
- Cause: `vite.config.js` reads env from the repo root. The Dockerfile sets `VITE_API_URL=/api/v1`; a checkout without a root `.env` builds the string `undefined` instead. The changed chunk hash ripples through the file names other chunks import, and brotli of the new names differs by a hundred bytes or so. The Node version is not the cause: the same variable gives byte-identical output outside Docker.
- Fix: reproduce with `VITE_API_URL=/api/v1 npm run build` from `front/`, and keep more headroom than this swing. Home was trimmed (relative skyline paths, turning-page CSS in the lazy chunk, minified `theme-init.js`, no modulepreload polyfill).
- Status: fixed
- Date: 2027-01-01

## Vitest reports an uncaught 57P01 although every test passed
- Signature: `Vitest caught 1 unhandled error` ... `Uncaught Exception: error: terminating connection due to administrator command` (`code: '57P01'`), originating in `payment-ledger-migration-0025.test.ts`. Intermittent.
- Cause: `pg` `pool.end()` resolves before the server has closed the sessions. The teardown's `DROP DATABASE ... WITH (FORCE)` could then terminate one, and `pg-pool` emits that as `error` on a pool with no listener.
- Fix: add an `error` listener to the scratch pool before ending it. Any test that force-drops a database right after `end()` needs the same.
- Status: fixed
- Date: 2026-12-22

## Dead-code gate fails on GitHub but passes locally
- Signature: the `fallow` job reports Unused devDependencies `@fontsource-variable/inter` and Unresolved imports `@fontsource-variable/inter/wght.css?raw` (`src/__tests__/interFont.test.js`), and warns `node_modules directory not found`.
- Cause: the hosted job runs on a bare checkout. A query import of a package file such as `?raw` cannot be resolved without installed packages, and the package then looks unused.
- Fix: in tests, read package files from disk through Node's resolver (`createRequire(import.meta.url).resolve` plus `readFileSync`).
- Reproduce: run the job's command in a clean export of the commit with nothing installed.
- Status: fixed
- Date: 2026-12-22

## nginx smoke test cannot bind its host port
- Signature: `smoke-nginx.sh` stops at `docker run` with `failed to bind host port 127.0.0.1:<port>/tcp: address already in use`.
- Cause: the script guessed a port and only checked `ss` for listeners; a socket that is bound but not listening, or one opened after the check, still holds the port.
- Fix: publish with an empty host port (`127.0.0.1::80`) and read the assigned one with `docker port`.
- Status: fixed
- Date: 2026-12-22

## Production backend image build hits `/app/node_modules` EACCES
- Signature: `npm ci` fails in `backend/Dockerfile` with `EACCES: permission denied, rmdir '/app/node_modules/.bin'` under `node:24-alpine`.
- Cause: the local `node:24-alpine` tag had been overwritten by an earlier app image: `docker-compose.dev.yml` names the built API image `node:24-alpine`. That effective image defaulted to UID 1000 (`node`), while `/app` and copied dependency files were root-owned during build. The official `node:24-alpine` base itself has no `USER` instruction.
- Fix: explicitly set `USER root` in both the `builder` and `production` stages before dependency installation/build steps; keep `USER node` for the production runtime. Root cause removed 2026-12-22: the `build:` keys for `api` and `web` are gone from `docker-compose.base.yml`, so the dev stack no longer tags anything as `node:24-alpine`.
- Guard: `docker compose -f docker-compose.base.yml -f docker-compose.dev.yml build --dry-run` reports "No services to build".
- Status: fixed
- Recovery (a tag already overwritten on a machine stays so until refreshed): `docker pull node:24-alpine`, or build with `--pull`.
- Date: 2026-12-20

## Resource search reverts a middle edit and moves the caret
- Signature: Resource search restores the previous query before the URL update commits.
- Cause: The controlled input depended on a router transition to update its value.
- Fix: Update the input immediately and reconcile it with changes to the URL query.
- Guard: `resources.test.jsx` checks the immediate value and caret, then Clear and Back.
- Status: fixed
- Date: 2026-12-18

## Unpublishing the last category tool fails the metadata test
- Signature: `seoMeta.test.js`: `/resources/category/email: expected false to be true`.
- Cause: The test treated all public paths as indexable; an empty category is public but marked noindex.
- Fix: Test public metadata separately from indexability; exercise an empty category's render, robots metadata and sitemap exclusion.
- Status: fixed
- Date: 2026-12-18

## Straight-apostrophe resource search misses Let’s Encrypt
- Signature: Searching for `Let's Encrypt` returns “No matching resources.”
- Cause: Matching treated straight and curly apostrophes as distinct.
- Fix: Normalize apostrophes in both the query and searchable text.
- Status: fixed
- Date: 2026-12-18

## A resource Documentation link opens the About page
- Signature: PostgreSQL or Git's Documentation button opens the same URL as its source citation.
- Cause: The docs destination duplicated the About source.
- Fix: Link the official docs separately and retain the About citations.
- Status: fixed
- Date: 2026-12-18

## A resource page's meta description exceeds the supported length
- Signature: `seoMeta.test.js` “gives every public route a keyword-bearing title and a description of sensible length”
- Cause: The category intro also supplies its meta description, and the original AI models intro was 174 characters.
- Fix: Edit the duplicated intro at its source in `front/src/content/resourceCategories.js`; keep the useful guidance within the existing 101–170 character check.
- Status: fixed
- Date: 2026-12-18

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
