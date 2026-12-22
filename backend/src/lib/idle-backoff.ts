// Idle backoff for the Nextcloud pollers. The timers stay at their base interval; while cycles
// keep finding nothing to do, more and more ticks are skipped, up to a cap. Only timer ticks are
// ever skipped: a boot, webhook or kick cycle always runs and returns the job to its base
// interval, as does a cycle that did something, failed or crashed. A skipped tick still asks the
// database (one statement, no HTTP) for work that needs no Nextcloud call to see.

import {
  IDLE_MAX_INTERVAL_MAX_MS,
  IDLE_MAX_INTERVAL_MIN_MS,
  MISSED_WEBHOOK_AGE_MS,
  MISSED_WEBHOOK_SUSPEND_MS,
} from "./constants";

/** What started a cycle. */
export type CycleReason = "boot" | "timer" | "webhook" | "kick";

/** What a finished cycle means for the schedule. */
type CycleVerdict = "idle" | "active" | "missed_webhook";

const REASON_RANK: Record<CycleReason, number> = { timer: 0, boot: 1, kick: 2, webhook: 3 };

/** The reason of one queued follow-up that stands for several requests. */
export function strongerReason(queued: CycleReason | null, next: CycleReason): CycleReason {
  return queued && REASON_RANK[queued] > REASON_RANK[next] ? queued : next;
}

export interface IdleBackoffOptions {
  intervalMs: number;
  /** Longest gap between idle cycles; 0, or not above `intervalMs`, means no backoff. */
  maxIdleMs: number;
  verdict: (result: unknown) => CycleVerdict;
  /** A database-only check run before a tick is skipped. */
  hasLocalWork: () => Promise<boolean>;
}

const IDLE_GRACE_CYCLES = 3;

/** Null when the options mean "no backoff": the caller then keeps its plain schedule. */
export function createIdleBackoff(options: IdleBackoffOptions | undefined) {
  if (!options || options.maxIdleMs <= options.intervalMs) return null;
  const { verdict, hasLocalWork } = options;
  // Ticks are counted, not timed, so clock changes and suspends cannot stretch a wait.
  const cap = Math.floor(options.maxIdleMs / options.intervalMs);
  let idle = 0;
  let skip = 0;
  let suspendedUntil = 0;
  let probe: Promise<void> | null = null;
  const reset = () => {
    idle = 0;
    skip = 0;
  };

  return {
    reset,
    /** A timer tick: calls `run` unless this tick is skipped. */
    tick(run: () => void) {
      if (probe) return;
      if (skip === 0 || Date.now() < suspendedUntil) return run();
      skip--;
      probe = hasLocalWork()
        // A failing probe runs the cycle, which handles and logs the failure.
        .catch(() => true)
        .then((work) => {
          probe = null;
          if (!work) return;
          reset();
          run();
        });
    },
    started(reason: CycleReason) {
      if (reason !== "timer") reset();
      if (reason === "webhook") suspendedUntil = 0;
    },
    finished(reason: CycleReason, result: unknown) {
      const outcome = verdict(result);
      if (outcome !== "idle") reset();
      if (outcome === "missed_webhook") suspendedUntil = Date.now() + MISSED_WEBHOOK_SUSPEND_MS;
      if (outcome !== "idle" || reason !== "timer" || Date.now() < suspendedUntil) return;
      // Bounded so the doubling below cannot overflow.
      idle = Math.min(idle + 1, 30);
      skip = Math.min(cap, 2 ** Math.max(0, idle - IDLE_GRACE_CYCLES)) - 1;
    },
    /** Resolves once no probe is running. */
    async settled() {
      await probe;
    },
  };
}

interface WarnLogger {
  warn(fields: Record<string, unknown>, msg: string): void;
}

const warnedVariables = new WeakMap<WarnLogger, Set<string>>();

/**
 * A `*_IDLE_MAX_INTERVAL_MS` variable. An invalid value warns once and uses the default: it must
 * never stop a worker.
 */
export function idleMaxIntervalMs(
  env: NodeJS.ProcessEnv,
  name: string,
  fallback: number,
  logger: WarnLogger
): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const value = /^\d+$/.test(raw) ? Number(raw) : Number.NaN;
  if (value === 0 || (value >= IDLE_MAX_INTERVAL_MIN_MS && value <= IDLE_MAX_INTERVAL_MAX_MS)) {
    return value;
  }
  const warned = warnedVariables.get(logger) ?? new Set<string>();
  warnedVariables.set(logger, warned);
  if (!warned.has(name)) {
    warned.add(name);
    logger.warn(
      { variable: name },
      `${name} must be 0 or ${IDLE_MAX_INTERVAL_MIN_MS} to ${IDLE_MAX_INTERVAL_MAX_MS}; using ${fallback}.`
    );
  }
  return fallback;
}

/**
 * Warns when a timer-started cycle found a submission that a configured webhook should have
 * announced long ago. Returns whether it warned.
 */
export function warnIfWebhookMissed(
  logger: WarnLogger,
  found: {
    reason: CycleReason | undefined;
    webhookSecret: string | null;
    formId: number;
    /** Ids not seen before this cycle. */
    ids: number[];
    /** Forms timestamps (Unix seconds) by submission id; an id without one is ignored. */
    submittedAt: Map<number, number>;
  }
): boolean {
  if (found.reason !== "timer" || !found.webhookSecret) return false;
  const cutoff = (Date.now() - MISSED_WEBHOOK_AGE_MS) / 1000;
  const late = found.ids.filter((id) => (found.submittedAt.get(id) ?? cutoff) < cutoff);
  if (!late.length) return false;
  logger.warn(
    { formId: found.formId, count: late.length, submissionIds: late.slice(0, 10) },
    "Form submissions found by the timer; the webhook is late or missing."
  );
  return true;
}

/** The verdict of a form poller's cycle result. */
export function formCycleVerdict(result: unknown): CycleVerdict {
  const cycle = result as { status: string; idle: boolean; missedWebhook: boolean };
  if (cycle.missedWebhook) return "missed_webhook";
  return cycle.status === "ok" && cycle.idle ? "idle" : "active";
}
