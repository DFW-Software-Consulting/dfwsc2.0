// Idle-cost budgets for the background workers: how many outbound HTTP requests and SQL statements
// one cycle costs when there is nothing to do. HTTP is counted with a vi.fn around the fake's
// fetch, SQL by spying on pg.Client.prototype.query (pool.query and Drizzle both go through it
// once per statement).
//
// IDLE_BUDGET_REPORT=1 prints one JSON line per worker and asserts nothing, so the same files can
// produce the "before" numbers on an older commit.

import { sql } from "drizzle-orm";
import { Client } from "pg";
import { expect, type Mock, vi } from "vitest";
import { db } from "../../db/client";
import { clearSettingsCache } from "../../lib/stripe-billing";

export const IDLE_BUDGET_REPORT = process.env.IDLE_BUDGET_REPORT === "1";
const IDLE_CYCLES = 5;

/** Maximum average per idle cycle. */
export interface IdleBudget {
  http: number;
  db: number;
}

export interface IdleMeasurement {
  worker: string;
  cycles: number;
  httpPerCycle: number;
  dbPerCycle: number;
  /** The distinct `status` values the measured cycles returned. */
  statuses: string[];
  /** For failure messages: every counted request and statement. */
  requests: string[];
  statements: string[];
}

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Installs `fake.fetch` as the global fetch behind a counter. Undo with vi.unstubAllGlobals(). */
export function stubCountedFetch(fake: { fetch: Fetch }): Mock<Fetch> {
  const fetchMock = vi.fn<Fetch>(fake.fetch);
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
}

/**
 * Runs `cycle` IDLE_CYCLES times and averages its cost. Call it after the worker has settled. The
 * 30 s settings cache is cleared before each cycle, because real ticks are a minute or more apart.
 *
 * Throws unless both counters see one known call first: a budget is a maximum, so a detached
 * counter would pass it. The HTTP one reaches the fake as a request for a path it does not serve.
 */
export async function measureIdle(options: {
  worker: string;
  fetchMock: Mock<Fetch>;
  cycle: () => Promise<{ status: string }>;
}): Promise<IdleMeasurement> {
  const { worker, fetchMock, cycle } = options;
  const statements: string[] = [];
  const statuses = new Set<string>();
  const query = Client.prototype.query as (...args: unknown[]) => unknown;
  const spy = vi.spyOn(Client.prototype, "query").mockImplementation(function (
    this: Client,
    ...args: unknown[]
  ) {
    const first = args[0] as string | { text: string };
    statements.push(typeof first === "string" ? first : first.text);
    return query.apply(this, args);
  } as never);
  try {
    // The same paths the workers use: Drizzle on the pool, and the global fetch.
    await db.execute(sql`SELECT 1`);
    if (statements.length !== 1) {
      throw new Error(`idle budget: the SQL counter saw ${statements.length} of 1 statement`);
    }
    statements.length = 0;
    fetchMock.mockClear();
    await fetch("https://idle-budget.invalid/probe").catch(() => undefined);
    if (fetchMock.mock.calls.length !== 1) {
      throw new Error(`idle budget: the HTTP counter saw ${fetchMock.mock.calls.length} of 1 call`);
    }
    fetchMock.mockClear();
    for (let i = 0; i < IDLE_CYCLES; i++) {
      clearSettingsCache();
      statuses.add((await cycle()).status);
    }
  } finally {
    spy.mockRestore();
  }
  return {
    worker,
    cycles: IDLE_CYCLES,
    httpPerCycle: fetchMock.mock.calls.length / IDLE_CYCLES,
    dbPerCycle: statements.length / IDLE_CYCLES,
    statuses: [...statuses],
    requests: fetchMock.mock.calls.map(
      ([input, init]) => `${init?.method ?? "GET"} ${new URL(String(input)).pathname}`
    ),
    statements,
  };
}

/** Report mode prints the counts; otherwise every cycle must be `ok` and within the budget. */
export function checkIdleBudget(measured: IdleMeasurement, budget: IdleBudget): void {
  const { worker, cycles, httpPerCycle, dbPerCycle } = measured;
  if (IDLE_BUDGET_REPORT) {
    process.stdout.write(`${JSON.stringify({ worker, cycles, httpPerCycle, dbPerCycle })}\n`);
    return;
  }
  expect(measured.statuses, `${worker}: cycle status`).toEqual(["ok"]);
  expect(
    httpPerCycle,
    `${worker}: HTTP per idle cycle\n${measured.requests.join("\n")}`
  ).toBeLessThanOrEqual(budget.http);
  expect(
    dbPerCycle,
    `${worker}: SQL per idle cycle\n${measured.statements.join("\n")}`
  ).toBeLessThanOrEqual(budget.db);
}
