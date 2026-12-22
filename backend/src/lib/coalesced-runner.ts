// Event-driven triggers for the background jobs. A job's own timer stays as the safety net;
// this runner lets an event (a webhook, a database write) start a cycle at once instead.
//
// At most one cycle runs at a time plus one queued behind it, so a burst of kicks becomes one
// run and one follow-up. A cycle that comes back "busy" (another process holds the job's
// advisory lock) is retried once after a short delay instead of being dropped.

import { KICK_BUSY_RETRY_MS } from "./constants";
import {
  type CycleReason,
  createIdleBackoff,
  type IdleBackoffOptions,
  strongerReason,
} from "./idle-backoff";

export interface CoalescedRunnerLogger {
  error(fields: Record<string, unknown>, msg: string): void;
}

export interface CoalescedRunnerOptions {
  name: string;
  logger: CoalescedRunnerLogger;
  /** Runs one cycle; its result is passed to `isBusy`. `reason` says what started it. */
  cycle: (reason: CycleReason) => Promise<unknown>;
  /** True when the cycle did nothing because another process held the lock. */
  isBusy?: (result: unknown) => boolean;
  /** Wait before the single retry of a busy cycle. */
  busyRetryMs?: number;
  /** `kick()` waits this long so a burst of writes becomes one cycle. */
  debounceMs?: number;
  /** Skips timer ticks while there is nothing to do. */
  idle?: IdleBackoffOptions;
}

export interface CoalescedRunner {
  /** Runs a cycle now, or queues one behind the running cycle. */
  trigger(reason?: CycleReason): void;
  /** The timer's trigger: does nothing while a cycle is running or the tick is backed off. */
  triggerIfIdle(): void;
  /** Debounced trigger for event sources. */
  kick(): void;
  /** Stops new cycles and waits for the running one. */
  stop(): Promise<void>;
}

const CRASHED = Symbol("crashed");

export function createCoalescedRunner(options: CoalescedRunnerOptions): CoalescedRunner {
  const { name, logger, cycle, isBusy, busyRetryMs = KICK_BUSY_RETRY_MS } = options;
  const debounceMs = options.debounceMs ?? 0;
  const backoff = createIdleBackoff(options.idle);
  let running: Promise<unknown> | null = null;
  let queued: CycleReason | null = null;
  let stopped = false;
  let debounceTimer: NodeJS.Timeout | null = null;
  let retryTimer: NodeJS.Timeout | null = null;

  const busy = (result: unknown) => {
    try {
      return isBusy?.(result) ?? false;
    } catch (error) {
      logger.error({ errorName: (error as Error)?.name, job: name }, "isBusy threw.");
      return false;
    }
  };

  const run = (reason: CycleReason, isRetry: boolean) => {
    queued = null;
    backoff?.started(reason);
    running = (async () => {
      try {
        return await cycle(reason);
      } catch (error) {
        logger.error({ errorName: (error as Error)?.name, job: name }, "Cycle crashed.");
        return CRASHED;
      }
    })()
      .then((outcome) => {
        running = null;
        if (outcome === CRASHED) backoff?.reset();
        else backoff?.finished(reason, outcome);
        if (stopped) return;
        if (queued) {
          run(queued, false);
        } else if (!isRetry && outcome !== CRASHED && busy(outcome)) {
          // The lock holder may be mid-cycle with stale data: look again shortly, once.
          retryTimer = setTimeout(() => {
            retryTimer = null;
            if (stopped) return;
            if (running) queued = strongerReason(queued, reason);
            else run(reason, true);
          }, busyRetryMs);
          retryTimer.unref();
        }
      })
      .catch((error) => {
        // The stored promise must never reject: stop() awaits it and nothing else does.
        running = null;
        logger.error({ errorName: (error as Error)?.name, job: name }, "Runner step failed.");
      });
  };
  const trigger = (reason: CycleReason = "kick") => {
    if (stopped) return;
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (running) {
      queued = strongerReason(queued, reason);
      return;
    }
    run(reason, false);
  };
  const tick = () => {
    if (!running) trigger("timer");
  };
  const triggerIfIdle = () => {
    if (running || !backoff) return tick();
    backoff.tick(tick);
  };
  const kick = () => {
    if (stopped) return;
    if (debounceMs <= 0) return trigger("kick");
    if (debounceTimer) return;
    debounceTimer = setTimeout(() => {
      debounceTimer = null;
      trigger("kick");
    }, debounceMs);
    debounceTimer.unref();
  };

  return {
    trigger,
    triggerIfIdle,
    kick,
    async stop() {
      stopped = true;
      if (debounceTimer) clearTimeout(debounceTimer);
      if (retryTimer) clearTimeout(retryTimer);
      debounceTimer = retryTimer = null;
      await backoff?.settled();
      while (running) await running;
    },
  };
}

// ── Registry ─────────────────────────────────────────────────────────────────
// Write sites call `kickJob(name)` without importing the job module (which would pull the
// Nextcloud/Stripe clients into every route). A job registers its runner when it starts.

export type KickableJob = "salesLead" | "billingMirror" | "portalMirror" | "stripeIdWriteback";

const registered = new Map<KickableJob, CoalescedRunner>();

export function registerKickable(job: KickableJob, runner: CoalescedRunner): () => void {
  registered.set(job, runner);
  return () => {
    if (registered.get(job) === runner) registered.delete(job);
  };
}

/** Starts (or queues) a cycle of a job. A no-op when the job is off or not started; never throws. */
export function kickJob(job: KickableJob): void {
  try {
    registered.get(job)?.kick();
  } catch {
    // A kick is an optimisation; the job's own timer is the safety net.
  }
}
