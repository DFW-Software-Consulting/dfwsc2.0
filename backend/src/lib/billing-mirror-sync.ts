import { and, eq } from "drizzle-orm";
import { db } from "../db/client";
import { billingCustomers, billingSnapshots, portalMirrorRows } from "../db/schema";
import {
  BILLING_KEY,
  BILLING_TABLE_TITLE,
  billingCellMatches,
  billingColumns,
  billingRowHash,
  renderBillingRow,
} from "./billing-mirror-render";
import { runBillingRefresh } from "./billing-snapshot";
import type { BillingValues } from "./billing-status";
import { createCoalescedRunner, registerKickable } from "./coalesced-runner";
import { KICK_DEBOUNCE_MS } from "./constants";
import {
  AuthBackoff,
  intVar,
  isAuthError,
  isOutage,
  type MirrorLogger,
  type MirrorMappingRow,
  PortalMirrorConfigError,
  type ProvisionCache,
  parseShareGroups,
  provisionMirrorTable,
  pushMirrorRow,
  reconcileMirrorRows,
  recordMirrorFailure,
  withMirrorLock,
} from "./mirror-table";
import { billingMirrorRequest, getNextcloudConfig, type NextcloudConfig } from "./nextcloud";
import { PortalMirrorNextcloud } from "./portal-mirror-nextcloud";
import type { RenderedValues } from "./portal-mirror-render";

// Read-only mirror of the billing side of the portal (billing_customers + billing_snapshots, the
// state of DFWSC's own clients as Stripe Customers on the platform account) into the Nextcloud
// Table "Client Billing". Reuses the Portal Accounts mirror's infrastructure (lib/mirror-table.ts:
// provisioning by title, read-only shares, advisory lock, per-row backoff, daily reconcile).
// Off unless BILLING_MIRROR=true. The database is the source of truth; edits made in Nextcloud
// are overwritten.
//
// Every cycle re-renders every row (a few dozen at most, one query) and writes only rows whose
// hash (billingRowHash) differs from the stored one, so a new sibling client code on a shared
// Customer or a renamed company needs no change tracking of its own. A cycle with nothing to write
// ends after that query: no lock and no Nextcloud call.
//
// Logs carry ids, counts and error names only.

const KIND = "billing" as const;
const STATE_KEY = "billing_table_id";
const CYCLE_LOCK_NAME = "billing_mirror_cycle";
const DEFAULT_SHARE_GROUPS = ["dfwsc-admins", "managers"];
const DEFAULT_SWEEP_INTERVAL_MS = 60 * 60 * 1000;
const MIN_SWEEP_INTERVAL_MS = 60_000;
const DEFAULT_INTERVAL_MS = 60_000;
const MIN_INTERVAL_MS = 10_000;
const DEFAULT_BATCH = 25;
const MAX_BATCH = 100;
const RECONCILE_EVERY_MS = 24 * 60 * 60 * 1000;

interface BillingMirrorSettings {
  nextcloud: NextcloudConfig;
  intervalMs: number;
  sweepIntervalMs: number;
  batch: number;
  shareGroups: string[];
  minGapMs: number;
}

type ConfigResult =
  | { status: "disabled" }
  | { status: "invalid"; problems: string[] }
  | { status: "ready"; settings: BillingMirrorSettings };

export function loadBillingMirrorConfig(env: NodeJS.ProcessEnv): ConfigResult {
  if (env.BILLING_MIRROR?.trim() !== "true") return { status: "disabled" };
  const problems: string[] = [];
  const nc = getNextcloudConfig(env);
  if (!nc.ok) {
    problems.push(
      nc.reason === "not_configured"
        ? "NEXTCLOUD_BASE_URL, NEXTCLOUD_USERNAME and NEXTCLOUD_APP_PASSWORD are required"
        : "NEXTCLOUD_BASE_URL must be a valid https:// URL"
    );
  }
  // The loop cadence and batch size are the Portal Accounts mirror's (PORTAL_MIRROR_*).
  const intervalMs = intVar(
    env.PORTAL_MIRROR_INTERVAL_MS,
    "PORTAL_MIRROR_INTERVAL_MS",
    MIN_INTERVAL_MS,
    24 * 60 * 60 * 1000,
    DEFAULT_INTERVAL_MS,
    problems
  );
  const batch = intVar(
    env.PORTAL_MIRROR_BATCH,
    "PORTAL_MIRROR_BATCH",
    1,
    MAX_BATCH,
    DEFAULT_BATCH,
    problems
  );
  const sweepIntervalMs = intVar(
    env.BILLING_SWEEP_INTERVAL_MS,
    "BILLING_SWEEP_INTERVAL_MS",
    MIN_SWEEP_INTERVAL_MS,
    7 * 24 * 60 * 60 * 1000,
    DEFAULT_SWEEP_INTERVAL_MS,
    problems
  );
  const shareGroups = parseShareGroups(
    env.BILLING_MIRROR_SHARE_GROUPS,
    "BILLING_MIRROR_SHARE_GROUPS",
    DEFAULT_SHARE_GROUPS,
    problems
  );
  if (!nc.ok || problems.length) return { status: "invalid", problems };
  return {
    status: "ready",
    settings: {
      nextcloud: nc.config,
      intervalMs,
      sweepIntervalMs,
      batch,
      shareGroups,
      minGapMs: 200,
    },
  };
}

// ── State ────────────────────────────────────────────────────────────────────

export interface BillingMirrorResult {
  status:
    | "disabled"
    | "invalid_config"
    | "nextcloud_unavailable"
    | "busy"
    | "backoff"
    | "error"
    | "ok";
  created: number;
  updated: number;
  unchanged: number;
  deleted: number;
  failed: number;
  reconciled: boolean;
}

const result = (
  status: BillingMirrorResult["status"],
  extra: Partial<BillingMirrorResult> = {}
): BillingMirrorResult => ({
  status,
  created: 0,
  updated: 0,
  unchanged: 0,
  deleted: 0,
  failed: 0,
  reconciled: false,
  ...extra,
});

const provisionCache: ProvisionCache = { current: null };
let lastReconcileAt = 0;
let lastLoggedProblem: string | null = null;
const authBackoff = new AuthBackoff();

export function resetBillingMirrorStateForTests() {
  provisionCache.current = null;
  lastReconcileAt = 0;
  lastLoggedProblem = null;
  authBackoff.reset();
}

function logProblemOnce(
  logger: MirrorLogger,
  key: string,
  fields: Record<string, unknown>,
  msg: string
) {
  if (lastLoggedProblem === key) return;
  lastLoggedProblem = key;
  logger.error(fields, msg);
}

// ── Cycle ────────────────────────────────────────────────────────────────────

/**
 * In one query: every row that should exist (one per billing_customers client code, snapshot or
 * not) and every billing row of portal_mirror_rows, including those whose client code is gone.
 */
async function loadState() {
  const mine = db.select().from(portalMirrorRows).where(eq(portalMirrorRows.kind, KIND)).as("mine");
  const joined = await db
    .select({
      customer: billingCustomers,
      snapshot: billingSnapshots,
      mapping: {
        kind: mine.kind,
        sourceId: mine.sourceId,
        ncRowId: mine.ncRowId,
        contentHash: mine.contentHash,
        syncedAt: mine.syncedAt,
        attempts: mine.attempts,
        nextAttemptAt: mine.nextAttemptAt,
        lastError: mine.lastError,
        updatedAt: mine.updatedAt,
      },
    })
    .from(billingCustomers)
    .leftJoin(billingSnapshots, eq(billingSnapshots.clientCode, billingCustomers.clientCode))
    .fullJoin(mine, eq(mine.sourceId, billingCustomers.clientCode));
  const mappings = new Map<string, MirrorMappingRow>();
  const rows = joined.flatMap(({ customer, snapshot, mapping }) => {
    if (mapping) mappings.set(mapping.sourceId, mapping as MirrorMappingRow);
    return customer ? [{ customer, snapshot }] : [];
  });
  const codesByCustomer = new Map<string, string[]>();
  for (const { customer } of rows) {
    codesByCustomer.set(customer.stripeCustomerId, [
      ...(codesByCustomer.get(customer.stripeCustomerId) ?? []),
      customer.clientCode,
    ]);
  }
  const expected = new Map<string, RenderedValues>(
    rows.map(({ customer, snapshot }) => [
      customer.clientCode,
      renderBillingRow({
        company: customer.company,
        clientCode: customer.clientCode,
        stripeCustomerId: customer.stripeCustomerId,
        sharedWith: (codesByCustomer.get(customer.stripeCustomerId) ?? []).filter(
          (code) => code !== customer.clientCode
        ),
        values: (snapshot?.rendered as BillingValues | null | undefined) ?? null,
        failed: snapshot ? snapshot.attempts > 0 || snapshot.lastError !== null : false,
        updatedAt: snapshot?.rendered ? snapshot.updatedAt : null,
        refreshedAt: snapshot?.refreshedAt ?? null,
      }),
    ])
  );
  return { expected, mappings };
}

/** True while a failed row waits for its next attempt. */
const isWaiting = (mapping: MirrorMappingRow | undefined) =>
  !!mapping?.nextAttemptAt && mapping.nextAttemptAt.getTime() > Date.now();

/** True when Nextcloud already holds this row. */
const isCurrent = (mapping: MirrorMappingRow | undefined, values: RenderedValues) =>
  mapping?.ncRowId != null && mapping.contentHash === billingRowHash(values);

/** The result of a cycle with nothing to write or delete, or null when there is work. */
async function idleResult(): Promise<BillingMirrorResult | null> {
  if (Date.now() - lastReconcileAt >= RECONCILE_EVERY_MS) return null;
  const { expected, mappings } = await loadState();
  let unchanged = 0;
  for (const [sourceId, values] of expected) {
    const mapping = mappings.get(sourceId);
    if (isWaiting(mapping)) continue;
    if (!isCurrent(mapping, values)) return null;
    unchanged += 1;
  }
  for (const [sourceId, mapping] of mappings) {
    if (!expected.has(sourceId) && !isWaiting(mapping)) return null;
  }
  return result("ok", { unchanged });
}

async function syncOnce(
  settings: BillingMirrorSettings,
  logger: MirrorLogger,
  cycleStart: Date
): Promise<BillingMirrorResult> {
  const nc = new PortalMirrorNextcloud(settings.nextcloud, settings.minGapMs, billingMirrorRequest);
  const out = result("ok");
  const { value: prov, changed } = await provisionMirrorTable(
    nc,
    {
      title: BILLING_TABLE_TITLE,
      emoji: "💳",
      stateKey: STATE_KEY,
      specs: billingColumns(),
      shareGroups: settings.shareGroups,
      baseUrl: settings.nextcloud.baseUrl,
      overrideTableId: null,
    },
    provisionCache,
    logger
  );
  if (changed) lastReconcileAt = 0; // rows or cells may be missing: reconcile this cycle

  let { expected, mappings } = await loadState();
  if (Date.now() - lastReconcileAt >= RECONCILE_EVERY_MS) {
    await reconcileMirrorRows(
      nc,
      prov,
      KIND,
      BILLING_KEY,
      expected,
      cycleStart,
      billingRowHash,
      billingCellMatches
    );
    lastReconcileAt = Date.now();
    out.reconciled = true;
    ({ expected, mappings } = await loadState()); // the reconcile rewrote mappings
  }

  let writes = 0;
  for (const [sourceId, values] of expected) {
    const mapping = mappings.get(sourceId);
    if (isWaiting(mapping)) continue;
    if (isCurrent(mapping, values)) {
      out.unchanged += 1;
      continue;
    }
    if (writes >= settings.batch) break;
    writes += 1;
    try {
      const outcome = await pushMirrorRow(
        nc,
        prov,
        KIND,
        sourceId,
        values,
        mapping ?? null,
        cycleStart,
        billingRowHash
      );
      out[outcome] += 1;
    } catch (error) {
      if (isOutage(error)) throw error;
      out.failed += 1;
      logger.warn(
        { clientCode: sourceId, errorName: (error as Error)?.name },
        "Billing mirror could not write a row; will retry with backoff."
      );
      await recordMirrorFailure(KIND, sourceId, mapping?.attempts ?? 0, error);
    }
  }

  // Rows whose client code is gone: remove from Nextcloud, then forget.
  for (const row of mappings.values()) {
    if (expected.has(row.sourceId) || isWaiting(row)) continue;
    try {
      if (row.ncRowId !== null) await nc.deleteRow(row.ncRowId);
      await db
        .delete(portalMirrorRows)
        .where(and(eq(portalMirrorRows.kind, KIND), eq(portalMirrorRows.sourceId, row.sourceId)));
      out.deleted += 1;
    } catch (error) {
      if (isOutage(error)) throw error;
      out.failed += 1;
      await recordMirrorFailure(KIND, row.sourceId, row.attempts, error);
    }
  }

  if (out.created || out.updated || out.deleted || out.failed || out.reconciled) {
    logger.info(
      {
        created: out.created,
        updated: out.updated,
        unchanged: out.unchanged,
        deleted: out.deleted,
        failed: out.failed,
        reconciled: out.reconciled,
      },
      "Billing mirror cycle finished."
    );
  }
  return out;
}

export async function runBillingMirrorCycle(options: {
  logger: MirrorLogger;
  env?: NodeJS.ProcessEnv;
  /** Tests only: overrides the 200 ms spacing between Nextcloud calls. */
  minGapMs?: number;
}): Promise<BillingMirrorResult> {
  const { logger, env = process.env } = options;
  const config = loadBillingMirrorConfig(env);
  if (config.status === "disabled") return result("disabled");
  if (config.status === "invalid") {
    logProblemOnce(
      logger,
      `invalid:${config.problems.join("|")}`,
      { problems: config.problems },
      "Billing mirror is enabled but its config is invalid; skipped."
    );
    return result("invalid_config");
  }
  if (options.minGapMs !== undefined) config.settings.minGapMs = options.minGapMs;
  if (Date.now() < authBackoff.until) return result("backoff");
  try {
    // An idle return proves nothing about Nextcloud: the auth backoff and the last logged problem
    // stay as they are. The probe only reads; every write is made under the lock after a re-read.
    const idle = await idleResult();
    if (idle) return idle;
    const outcome = await withMirrorLock(CYCLE_LOCK_NAME, logger, result("busy"), (started) =>
      syncOnce(config.settings, logger, started)
    );
    if (outcome.status === "ok") {
      lastLoggedProblem = null;
      authBackoff.succeeded();
    }
    return outcome;
  } catch (error) {
    if (error instanceof PortalMirrorConfigError) {
      logProblemOnce(
        logger,
        `config:${error.detail}`,
        { detail: error.detail },
        "Billing mirror misconfigured."
      );
      return result("invalid_config");
    }
    if (isOutage(error)) {
      if (isAuthError(error)) authBackoff.failed(config.settings.intervalMs);
      logger.warn({ errorName: (error as Error).name }, "Billing mirror: Nextcloud unavailable.");
      return result("nextcloud_unavailable");
    }
    logger.error({ errorName: (error as Error)?.name }, "Billing mirror cycle failed.");
    return result("error");
  }
}

export interface BillingMirrorRunner {
  stop(): Promise<void>;
}

/**
 * Starts the loops, or returns null when the flag is off or the config invalid. Never throws.
 * Every `PORTAL_MIRROR_INTERVAL_MS`: refresh dirty snapshots, then mirror. At boot and every
 * `BILLING_SWEEP_INTERVAL_MS`: refresh every Customer (covers a missing webhook endpoint and
 * invoices that become overdue with no event), then mirror.
 */
export function startBillingMirror(
  logger: MirrorLogger,
  env: NodeJS.ProcessEnv = process.env
): BillingMirrorRunner | null {
  const config = loadBillingMirrorConfig(env);
  if (config.status === "disabled") return null;
  if (config.status === "invalid") {
    logger.error(
      { problems: config.problems },
      "Billing mirror is enabled but its config is invalid; not started."
    );
    return null;
  }

  let sweepPending = false;
  const runner = createCoalescedRunner({
    name: "billing-mirror",
    logger,
    cycle: async () => {
      const all = sweepPending;
      sweepPending = false;
      try {
        await runBillingRefresh({ logger, all });
      } catch (error) {
        logger.error({ errorName: (error as Error)?.name }, "Billing refresh crashed.");
      }
      return runBillingMirrorCycle({ logger, env });
    },
    isBusy: (r) => (r as BillingMirrorResult).status === "busy",
    debounceMs: KICK_DEBOUNCE_MS,
  });
  const trigger = (sweep: boolean) => {
    sweepPending ||= sweep;
    runner.trigger();
  };
  const unregister = registerKickable("billingMirror", runner);
  const timer = setInterval(() => trigger(false), config.settings.intervalMs);
  const sweepTimer = setInterval(() => trigger(true), config.settings.sweepIntervalMs);
  timer.unref();
  sweepTimer.unref();
  trigger(true);
  logger.info(
    {
      intervalMs: config.settings.intervalMs,
      sweepIntervalMs: config.settings.sweepIntervalMs,
      batch: config.settings.batch,
    },
    "Billing mirror started."
  );
  return {
    async stop() {
      unregister();
      clearInterval(timer);
      clearInterval(sweepTimer);
      await runner.stop();
    },
  };
}
