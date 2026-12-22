import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCoalescedRunner } from "../../lib/coalesced-runner";
import { createCyclePoller } from "../../lib/cycle-poller";

describe("createCyclePoller", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  const deferred = () => {
    let resolve!: () => void;
    const promise = new Promise<void>((r) => {
      resolve = r;
    });
    return { promise, resolve };
  };

  it("runs a cycle on trigger and on every interval tick", async () => {
    const cycle = vi.fn(async () => undefined);
    const poller = createCyclePoller({
      logger: { error: vi.fn() },
      cycle,
      intervalMs: 1000,
      crashMessage: "crashed",
    });
    poller.trigger();
    expect(cycle).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(cycle).toHaveBeenCalledTimes(2);
    await poller.stop();
  });

  it("queues exactly one follow-up for triggers during a running cycle", async () => {
    const first = deferred();
    const cycle = vi
      .fn()
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValue(undefined);
    const poller = createCyclePoller({
      logger: { error: vi.fn() },
      cycle,
      intervalMs: 60_000,
      crashMessage: "crashed",
    });
    poller.trigger();
    poller.trigger();
    poller.trigger();
    expect(cycle).toHaveBeenCalledTimes(1);
    first.resolve();
    await vi.advanceTimersByTimeAsync(0);
    expect(cycle).toHaveBeenCalledTimes(2);
    await poller.stop();
  });

  it("logs the crash message with the error name only and keeps polling", async () => {
    const error = vi.fn();
    const cycle = vi.fn().mockRejectedValueOnce(new TypeError("secret detail"));
    const poller = createCyclePoller({
      logger: { error },
      cycle,
      intervalMs: 1000,
      crashMessage: "Cycle crashed.",
    });
    poller.trigger();
    await vi.advanceTimersByTimeAsync(0);
    expect(error).toHaveBeenCalledWith({ errorName: "TypeError" }, "Cycle crashed.");
    cycle.mockResolvedValue(undefined);
    await vi.advanceTimersByTimeAsync(1000);
    expect(cycle).toHaveBeenCalledTimes(2);
    await poller.stop();
  });

  it("stop() clears the timer, runs onStop, waits for the running cycle and blocks new ones", async () => {
    const running = deferred();
    const cycle = vi.fn(() => running.promise);
    const onStop = vi.fn();
    const poller = createCyclePoller({
      logger: { error: vi.fn() },
      cycle,
      intervalMs: 1000,
      crashMessage: "crashed",
      onStop,
    });
    poller.trigger();
    poller.trigger(); // queued follow-up must be dropped once stopped
    let stopped = false;
    const stopping = poller.stop().then(() => {
      stopped = true;
    });
    expect(onStop).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5000);
    expect(stopped).toBe(false);
    running.resolve();
    await stopping;
    poller.trigger();
    expect(cycle).toHaveBeenCalledTimes(1);
  });
});

// The idle backoff as both runners apply it: only timer ticks are skipped, and everything else
// returns the job to its base interval.
const BASE = 1000;
type Verdict = "idle" | "active" | "missed_webhook";

function setup(kind: "cycle poller" | "coalesced runner", maxIdleMs = 10 * BASE) {
  const state = { verdict: "idle" as Verdict, crash: false, work: false, probeFails: false };
  const reasons: string[] = [];
  const cycle = vi.fn(async (reason: string) => {
    reasons.push(reason);
    if (state.crash) throw new Error("boom");
    return state.verdict;
  });
  const idle = {
    intervalMs: BASE,
    maxIdleMs,
    verdict: (result: unknown) => result as Verdict,
    hasLocalWork: vi.fn(async () => {
      if (state.probeFails) throw new Error("db down");
      return state.work;
    }),
  };
  const logger = { error: vi.fn() };
  let runner: { trigger(reason?: "webhook"): void; kick?(): void; stop(): Promise<void> };
  let timer: NodeJS.Timeout | undefined;
  if (kind === "cycle poller") {
    runner = createCyclePoller({ logger, cycle, intervalMs: BASE, crashMessage: "x", idle });
  } else {
    const coalesced = createCoalescedRunner({ name: "t", logger, cycle, idle });
    timer = setInterval(coalesced.triggerIfIdle, BASE);
    runner = coalesced;
  }
  return {
    state,
    reasons,
    idle,
    runner,
    async ticks(n: number) {
      const before = cycle.mock.calls.length;
      for (let i = 0; i < n; i++) await vi.advanceTimersByTimeAsync(BASE);
      return cycle.mock.calls.length - before;
    },
    async stop() {
      clearInterval(timer);
      await runner.stop();
    },
  };
}

describe.each(["cycle poller", "coalesced runner"] as const)("idle backoff: %s", (kind) => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  /** Warms up to the cap, then checks that ticks really are skipped. */
  async function backedOff(t: ReturnType<typeof setup>) {
    await t.ticks(60);
    expect(await t.ticks(100)).toBe(10);
  }

  it("runs one cycle per cap once idle, and probes on each skipped tick", async () => {
    const t = setup(kind);
    await backedOff(t);
    t.idle.hasLocalWork.mockClear();
    await t.ticks(100);
    expect(t.idle.hasLocalWork).toHaveBeenCalledTimes(90);
    await t.stop();
  });

  it.each([
    ["a kick", (t: ReturnType<typeof setup>) => (t.runner.kick ?? t.runner.trigger)()],
    ["a webhook", (t: ReturnType<typeof setup>) => t.runner.trigger("webhook")],
  ])("returns to the base interval after %s", async (_name, event) => {
    const t = setup(kind);
    await backedOff(t);
    event(t);
    await vi.advanceTimersByTimeAsync(0);
    expect(await t.ticks(3)).toBe(3);
    await t.stop();
  });

  it.each(["crash", "non-ok result"])("stays at the base interval after a %s", async (what) => {
    const t = setup(kind);
    await backedOff(t);
    if (what === "crash") t.state.crash = true;
    else t.state.verdict = "active";
    await t.ticks(10);
    expect(await t.ticks(20)).toBe(20);
    await t.stop();
  });

  it.each(["local work", "a failing probe"])("runs the skipped tick on %s", async (what) => {
    const t = setup(kind);
    await backedOff(t);
    if (what === "local work") t.state.work = true;
    else t.state.probeFails = true;
    expect(await t.ticks(1)).toBe(1);
    await t.stop();
  });

  it("suspends backoff after a missed webhook until a webhook cycle", async () => {
    const t = setup(kind);
    t.state.verdict = "missed_webhook";
    await t.ticks(1);
    t.state.verdict = "idle";
    expect(await t.ticks(30)).toBe(30);
    (t.runner.kick ?? t.runner.trigger)(); // a kick is not a webhook
    expect(await t.ticks(30)).toBe(30);
    t.runner.trigger("webhook");
    await backedOff(t);
    await t.stop();
  });

  it("a cap at or below the interval means no backoff and no probe", async () => {
    const t = setup(kind, BASE);
    expect(await t.ticks(50)).toBe(50);
    expect(t.idle.hasLocalWork).not.toHaveBeenCalled();
    await t.stop();
  });

  it("stop() waits for a running probe and starts nothing after it", async () => {
    const t = setup(kind);
    await backedOff(t);
    let release!: (work: boolean) => void;
    t.idle.hasLocalWork.mockImplementationOnce(
      () =>
        new Promise<boolean>((resolve) => {
          release = resolve;
        })
    );
    const before = t.reasons.length;
    // The next skipped tick starts the probe.
    for (let i = 0; i < 20 && !release; i++) await t.ticks(1);
    const ran = t.reasons.length - before;
    let stopped = false;
    const stopping = t.stop().then(() => {
      stopped = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(stopped).toBe(false);
    release(true);
    await stopping;
    expect(t.reasons.length - before).toBe(ran);
  });
});
