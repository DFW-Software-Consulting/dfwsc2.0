# Backup, observability and health

Release and compose shape: [deploy-release.md](deploy-release.md). Backup guide and restore drill: [docs/BACKUP.md](../BACKUP.md). Env vars: [docs/ENVIRONMENT.md](../ENVIRONMENT.md).

## Backup image (`backup/`)
- `backup/Dockerfile`: Alpine, `postgresql17-client`, `aws-cli`, `supercronic`, `tini`; runs as a non-root `backup` user. Entrypoint `scripts/scheduler.sh` writes a one-line crontab from `BACKUP_SCHEDULE` and runs `backup.sh` under `flock -n`, so runs never overlap.
- `scripts/backup.sh`: `pg_dump` to `<timestamp>_<db>.sql.gz.partial`, then `gzip -t` and a check for the dump-complete trailer, and only then a rename to `.sql.gz`. Prunes local dumps older than `BACKUP_RETENTION_DAYS` (0 disables). Uploads to S3-compatible storage when a bucket is set; `BACKUP_REQUIRE_REMOTE` makes a missing bucket a failure.
- Success heartbeat file is written only after dump and upload succeed. `scripts/healthcheck.sh` fails when it is missing or older than `BACKUP_HEARTBEAT_MAX_AGE` (default 90000 s). A failed prune exits non-zero after the heartbeat.
- In `docker-compose.prod.yml` the `backup` service mounts the `postgres_backups` volume at `/backups`, has 128M and 0.25 CPU limits, and gets its settings from the env block (names in ENVIRONMENT.md). No bucket means local-only backups on that volume.
- Restore: `scripts/restore.sh` needs `RESTORE_CONFIRM=yes`, takes a local path, `s3://` URL or basename, and overwrites the target database. Use `make backup-restore FILE=... RESTORE_CONFIRM=yes` or `docker exec` into the backup container. Rehearse per BACKUP.md; never test on live data. Restore refuses a dump without the "dump complete" trailer, runs in one transaction with `ON_ERROR_STOP`, and asks for the database name on a TTY. `backup.sh` deletes `.partial` files older than 24 h. Makefile helpers: `backup-build`, `backup-shell`, `backup-now`, `backup-list`.

## Dev log aggregation (`observability/`)
- `loki` and `alloy` are services in `docker-compose.base.yml`; the prod compose file has neither. Loki publishes port 3100 (can clash with another local Loki). Loki keeps 7 days, set by retention flags on its `command` in `docker-compose.base.yml`.
- Production container logs are capped per service in `docker-compose.prod.yml` (json-file, 10 MB x 3), so older lines are dropped.
- `observability/config.alloy` discovers Docker containers through the Docker socket and pushes to Loki with labels `container`, `stream` and `service` (the compose service name). Query by those labels.

## Health and metrics (`backend/src/routes/`)
- `health.ts`: `GET /api/v1/health` runs `SELECT 1`; 200 `{status:"ok"}` or 503 on database failure. The route has `logLevel: "warn"`: no request lines for a probe, the 503 path still logs its error. A probe unanswered after `HEALTH_SLOW_PROBE_MS` (4 s, below the healthcheck timeout) writes one `warn` line. The prod `api` healthcheck in `docker-compose.prod.yml` uses it; nginx only proxies `/api/` and does not call it.
- `metrics.ts`: `GET /api/v1/metrics`, Prometheus text. Fail closed: no `METRICS_TOKEN` gives 404; wrong or missing `Authorization: Bearer` gives 401 (constant-time compare). It reports counts (clients, webhooks, unprocessed webhooks), circuit-breaker state for Stripe, SMTP and Nextcloud, and last-cycle status for the sales-lead, onboarding and write-back workers. A new worker should add its gauges here.
- Circuit breakers share `lib/breaker-options.ts` (one 1 s bucket-rotation interval, no snapshots or percentiles); a new breaker must spread `sharedBreakerOptions`.

## Retention and logging
- `lib/webhook-retention.ts`: `pruneProcessedWebhookEvents` deletes only rows with a non-null `processedAt` older than `WEBHOOK_EVENT_RETENTION_MS` (30 days, `lib/constants.ts`). Unprocessed rows are never pruned. `index.ts` runs it at startup and every `WEBHOOK_PRUNE_INTERVAL_MS` (24 h); a failure is logged and does not stop the server.
- Logging: Fastify's built-in pino logger (silent under `NODE_ENV=test`). Request ids reuse a valid inbound `X-Request-Id`, otherwise a UUID, so lines correlate in Loki. Log errors through `lib/safe-error-log.ts` (`errorLogFields`, `retryErrorFields`), which keeps database and Stripe error text, parameters and row values out of logs.
