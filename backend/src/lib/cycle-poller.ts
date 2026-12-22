// Timer-driven poller shared by the Nextcloud form automations: at most one cycle runs at a time
// plus one queued behind it, so a burst of triggers becomes one run and one follow-up.

import {
  type CycleReason,
  createIdleBackoff,
  type IdleBackoffOptions,
  strongerReason,
} from "./idle-backoff";

export interface CyclePollerLogger {
  error(fields: Record<string, unknown>, msg: string): void;
}

export interface CyclePollerOptions {
  logger: CyclePollerLogger;
  /** Runs one cycle; `reason` says what started it. */
  cycle: (reason: CycleReason) => Promise<unknown>;
  intervalMs: number;
  /** Logged (with the error name only) when a cycle throws. */
  crashMessage: string;
  /** Runs inside `stop()` after the timer is cleared and before waiting for the running cycle. */
  onStop?: () => void;
  /** Skips timer ticks while there is nothing to do. */
  idle?: IdleBackoffOptions;
}

export interface CyclePoller {
  /** Asks for a cycle now. One runs at a time; a request during a cycle queues one more. */
  trigger(reason?: CycleReason): void;
  /** Stops the timer and waits for a running cycle to finish. */
  stop(): Promise<void>;
}

/** Starts the interval timer; the first cycle runs only once the caller calls `trigger()`. */
export function createCyclePoller(options: CyclePollerOptions): CyclePoller {
  const { logger, cycle, intervalMs, crashMessage, onStop } = options;
  const backoff = createIdleBackoff(options.idle);
  let running: Promise<unknown> | null = null;
  let queued: CycleReason | null = null;
  let stopped = false;
  const run = (reason: CycleReason) => {
    backoff?.started(reason);
    running = cycle(reason)
      .then((result) => backoff?.finished(reason, result))
      .catch((error: unknown) => {
        backoff?.reset();
        logger.error({ errorName: (error as Error)?.name }, crashMessage);
      })
      .finally(() => {
        running = null;
        const next = queued;
        queued = null;
        if (next && !stopped) run(next);
      });
  };
  const trigger = (reason: CycleReason = "kick") => {
    if (stopped) return;
    if (running) {
      queued = strongerReason(queued, reason);
      return;
    }
    run(reason);
  };
  const timer = setInterval(() => {
    // A tick during a cycle queues a follow-up, as any other request does.
    if (running || !backoff) return trigger("timer");
    backoff.tick(() => trigger("timer"));
  }, intervalMs);
  timer.unref();

  return {
    trigger,
    async stop() {
      stopped = true;
      clearInterval(timer);
      onStop?.();
      await backoff?.settled();
      while (running) await running;
    },
  };
}
