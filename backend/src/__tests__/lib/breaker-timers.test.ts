import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const CONFIG = { baseUrl: "https://cloud.example.com", username: "test", appPassword: "test" };
const REQUEST = { method: "GET", path: "/status.php", label: "status.get" };

// The modules are loaded fresh under fake timers, so every timer they create is a fake one.
async function loadBreakers() {
  vi.resetModules();
  return {
    circuits: await import("../../lib/circuit-breakers"),
    nextcloud: await import("../../lib/nextcloud"),
  };
}

const fail = () => Promise.reject(new Error("down"));

describe("circuit breaker timers", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("rotates every breaker's window from one interval and takes no snapshots", async () => {
    const setIntervalSpy = vi.spyOn(globalThis, "setInterval");

    await loadBreakers();

    expect(setIntervalSpy.mock.calls.map((call) => call[1])).toEqual([1_000]);
    expect(vi.getTimerCount()).toBe(1);
  });

  it("opens on repeated failures, drops the counts with the window and recovers", async () => {
    const { circuits } = await loadBreakers();
    for (let i = 0; i < 5; i++) {
      await expect(circuits.withSmtpCircuit(fail)).rejects.toThrow("down");
    }
    expect(circuits.getCircuitBreakerStates().smtp).toMatchObject({ open: true, failures: 5 });

    await vi.advanceTimersByTimeAsync(11_000);
    expect(circuits.getCircuitBreakerStates().smtp).toMatchObject({ open: true, failures: 0 });

    await vi.advanceTimersByTimeAsync(20_000);
    await expect(circuits.withSmtpCircuit(async () => "ok")).resolves.toBe("ok");
    expect(circuits.getCircuitBreakerStates().smtp).toMatchObject({ closed: true, successes: 1 });
  });

  it("trips the Nextcloud breaker only on failures inside the rolling window", async () => {
    const { nextcloud } = await loadBreakers();
    vi.stubGlobal("fetch", vi.fn(fail));
    const call = () =>
      expect(nextcloud.nextcloudRequest(CONFIG, REQUEST)).rejects.toThrow("status.get");

    for (let i = 0; i < 4; i++) await call();
    await vi.advanceTimersByTimeAsync(11_000);
    await call();
    expect(nextcloud.getNextcloudBreakerState()).toMatchObject({ open: false, failures: 1 });

    for (let i = 0; i < 4; i++) await call();
    expect(nextcloud.getNextcloudBreakerState()).toMatchObject({ open: true, failures: 5 });
  });
});
