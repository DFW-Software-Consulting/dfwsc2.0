// What one idle tick of the three form pollers and the contact sync may cost, what a skipped
// (backed-off) tick may cost, and that backing off never loses or wrongly delays work. See
// helpers/idle-budget.ts (IDLE_BUDGET_REPORT=1 prints the counts instead of asserting).
import { and, eq, getTableName, sql } from "drizzle-orm";
import { Client } from "pg";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const customers = vi.hoisted(() => ({ list: vi.fn(), update: vi.fn() }));

vi.mock("../../lib/stripe", async () => {
  const { fakeInvoicing } = await import("../helpers/fake-stripe-invoicing");
  // The invoicing fake is a Proxy, so the two Customer calls it does not serve are layered on.
  const stripe = new Proxy({} as Record<string, unknown>, {
    get: (_target, resource: string) =>
      resource === "customers"
        ? {
            ...customers,
            retrieve: (...args: unknown[]) => fakeInvoicing.invoke("customers.retrieve", args),
          }
        : fakeInvoicing.stripe[resource],
  });
  return { stripe };
});

import { db, pool } from "../../db/client";
import {
  billingCustomers,
  billingRequestSubmissions,
  billingRequestSyncState,
  billingSnapshots,
  clientOnboardingSubmissions,
  clientOnboardingSyncState,
  contactStripeSyncBooks,
  contactStripeSyncCards,
  portalMirrorRows,
  portalMirrorState,
  salesLeadSubmissions,
  salesLeadSyncState,
} from "../../db/schema";
import {
  getBillingRequestsStats,
  getBillingRequestsWebhook,
  resetBillingRequestsStateForTests,
  runBillingRequestsCycle,
  startBillingRequests,
} from "../../lib/billing-request-sync";
import { resetCircuitBreakersForTests } from "../../lib/circuit-breakers";
import {
  getClientOnboardingStats,
  getClientOnboardingWebhook,
  resetClientOnboardingStateForTests,
  runClientOnboardingCycle,
  startClientOnboarding,
} from "../../lib/client-onboarding-sync";
import {
  resetContactStripeSyncStateForTests,
  runContactStripeSyncCycle,
  startContactStripeSync,
} from "../../lib/contact-stripe-sync";
import { resetNextcloudBreakerForTests } from "../../lib/nextcloud";
import {
  getSalesLeadSyncStats,
  getSalesLeadWebhook,
  resetSalesLeadSyncStateForTests,
  runSalesLeadCycle,
  startSalesLeadPoller,
  triggerSalesLeadSync,
} from "../../lib/sales-lead-sync";
import { FAKE_FORM_ID, FakeNextcloud, salesLeadEnv } from "../helpers/fake-nextcloud";
import {
  type BillingAnswers,
  BR_FORM_ID,
  billingRequestEnv,
  FakeBillingRequestNextcloud,
} from "../helpers/fake-nextcloud-billing-requests";
import {
  FakeOnboardingNextcloud,
  ONB_FORM_ID,
  onboardingEnv,
} from "../helpers/fake-nextcloud-onboarding";
import { fakeInvoicing } from "../helpers/fake-stripe-invoicing";
import {
  checkIdleBudget,
  IDLE_BUDGET_REPORT,
  measureIdle,
  stubCountedFetch,
} from "../helpers/idle-budget";

const SECRET = "idle-budget-webhook-secret-0123456789abcdef";
const DAY_MS = 24 * 60 * 60 * 1000;

let lines: { level: string; text: string }[] = [];
const rec =
  (level: string) =>
  (...args: unknown[]) => {
    lines.push({ level, text: JSON.stringify(args) });
  };
const logger = { info: rec("info"), warn: rec("warn"), error: rec("error") } as never;
const warnings = (part: string) => lines.filter((l) => l.level === "warn" && l.text.includes(part));
const LATE = "found by the timer";

type Fetch = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
interface Fake {
  fetch: Fetch;
}

// ── Counting and settling ────────────────────────────────────────────────────

const count = { http: 0, sql: 0, busy: 0, cycles: 0, activity: 0 };

/** The first request of every cycle: the form listing, or the contact sync REPORT. */
const startsCycle = (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  if (init?.method === "REPORT") return String(init.body).includes("sync-collection");
  return url.pathname.endsWith("/submissions") && url.searchParams.get("offset") === "0";
};

function instrument(fake: Fake, before?: (input: string | URL | Request) => Promise<unknown>) {
  vi.stubGlobal(
    "fetch",
    vi.fn<Fetch>(async (input, init) => {
      count.http++;
      count.activity++;
      count.busy++;
      if (startsCycle(input, init)) count.cycles++;
      try {
        await before?.(input);
        return await fake.fetch(input, init);
      } finally {
        count.busy--;
      }
    })
  );
}

function spyOnSql() {
  const query = Client.prototype.query as (...args: unknown[]) => unknown;
  vi.spyOn(Client.prototype, "query").mockImplementation(function (
    this: Client,
    ...args: unknown[]
  ) {
    count.sql++;
    count.activity++;
    count.busy++;
    const done = () => {
      count.busy--;
    };
    const last = args.at(-1);
    if (typeof last === "function") {
      args[args.length - 1] = (...result: unknown[]) => {
        done();
        (last as (...a: unknown[]) => void)(...result);
      };
      return query.apply(this, args);
    }
    const out = query.apply(this, args) as PromiseLike<unknown>;
    out.then(done, done);
    return out;
  } as never);
}

/** Real time: waits until no statement or request has been running for a few milliseconds. */
async function settle() {
  let quiet = 0;
  let seen = -1;
  while (quiet < 4) {
    await new Promise((resolve) => setTimeout(resolve, 1));
    quiet = count.busy === 0 && seen === count.activity ? quiet + 1 : 0;
    seen = count.activity;
  }
}

async function tick(intervalMs: number) {
  vi.advanceTimersByTime(intervalMs);
  await settle();
}

/** How many of the next `n` ticks started a cycle. */
async function executed(n: number, intervalMs: number) {
  const before = count.cycles;
  for (let i = 0; i < n; i++) await tick(intervalMs);
  return count.cycles - before;
}

/** Ticks until one is skipped; returns its cost, or null when every tick ran. */
async function untilSkipped(intervalMs: number, limit = 60) {
  for (let i = 0; i < limit; i++) {
    const before = { ...count };
    await tick(intervalMs);
    if (count.cycles === before.cycles) {
      return { http: count.http - before.http, sql: count.sql - before.sql };
    }
  }
  return null;
}

// ── Workers ──────────────────────────────────────────────────────────────────

type Runner = { stop(): Promise<void> } | null;
let runners: { stop(): Promise<void> }[] = [];

function started(runner: Runner) {
  if (runner) runners.push(runner);
  return runner;
}

async function stopAll() {
  for (const runner of runners) await runner.stop();
  runners = [];
}

const LEAD = {
  Company: "Zephyrine Widgets LLC",
  "Contact name": "Ophelia Quartermaine",
  Email: "ophelia@zephyrine.example",
  Source: "Referral",
  Temperature: "Warm",
};

const INTAKE = {
  company: "Zephyrine Widgets LLC",
  contact_name: "Ophelia Quartermaine",
  email: "ophelia@zephyrine.example",
  phone: "+1 214 555 0199",
  project_name: "Warehouse Portal",
  start_date: "2026-11-02",
  target_date: "2027-01-29",
  summary: "Build the warehouse portal MVP",
};

const INVOICE: BillingAnswers = {
  client_code: "CP-004",
  company: "Emmut Properties Corp",
  kind: "One-off invoice",
  description: "October retainer",
  amount_usd: "1500.00",
};

function formWorker<F extends Fake>(spec: {
  name: string;
  formId: number;
  intervalMs: number;
  table:
    | typeof salesLeadSubmissions
    | typeof clientOnboardingSubmissions
    | typeof billingRequestSubmissions;
  make: () => F;
  add: (fake: F, id: number) => void;
  env: (overrides?: Record<string, string | undefined>) => NodeJS.ProcessEnv;
  secretVar: string;
  run: (env: NodeJS.ProcessEnv) => Promise<{ status: string; completed: number }>;
  start: (env: NodeJS.ProcessEnv) => Runner;
  lastCycleAt: () => Date | null;
}) {
  return {
    ...spec,
    env: (overrides: Record<string, string | undefined> = {}) =>
      spec.env({ [spec.secretVar]: SECRET, ...overrides }),
    /** Starts the poller and waits for its boot cycle. */
    async boot(env: NodeJS.ProcessEnv) {
      const runner = started(spec.start(env));
      expect(runner).not.toBeNull();
      await vi.waitFor(() => expect(spec.lastCycleAt()).not.toBeNull(), { timeout: 10_000 });
      await settle();
    },
    row: async (id: number) =>
      (
        await db
          .select({ status: spec.table.status, claimedAt: spec.table.claimedAt })
          .from(spec.table)
          .where(and(eq(spec.table.formId, spec.formId), eq(spec.table.submissionId, id)))
      )[0],
    insert: (id: number, extra: Record<string, unknown>) =>
      db.insert(spec.table).values({ formId: spec.formId, submissionId: id, ...extra } as never),
  };
}

const sales = formWorker({
  name: "sales lead",
  formId: FAKE_FORM_ID,
  intervalMs: 120_000,
  table: salesLeadSubmissions,
  make: () => new FakeNextcloud(),
  add: (fake, id) => fake.addSubmission(id, LEAD),
  env: salesLeadEnv,
  secretVar: "SALES_LEAD_WEBHOOK_SECRET",
  run: (env) => runSalesLeadCycle({ logger, env }),
  start: (env) => startSalesLeadPoller(logger, env),
  lastCycleAt: () => getSalesLeadSyncStats().lastCycleAt,
});

const onboarding = formWorker({
  name: "client onboarding",
  formId: ONB_FORM_ID,
  intervalMs: 300_000,
  table: clientOnboardingSubmissions,
  make: () => new FakeOnboardingNextcloud(),
  add: (fake, id) => fake.addSubmission(id, INTAKE),
  env: onboardingEnv,
  secretVar: "CLIENT_ONBOARDING_WEBHOOK_SECRET",
  run: (env) => runClientOnboardingCycle({ logger, env }),
  start: (env) => startClientOnboarding(logger, env),
  lastCycleAt: () => getClientOnboardingStats().lastCycleAt,
});

const billing = formWorker({
  name: "billing requests",
  formId: BR_FORM_ID,
  intervalMs: 300_000,
  table: billingRequestSubmissions,
  make: () => new FakeBillingRequestNextcloud(),
  add: (fake, id) => fake.addSubmission(id, INVOICE),
  env: billingRequestEnv,
  secretVar: "BILLING_REQUESTS_WEBHOOK_SECRET",
  run: (env) => runBillingRequestsCycle({ logger, env, minGapMs: 0 }),
  start: (env) => startBillingRequests(logger, env),
  lastCycleAt: () => getBillingRequestsStats().lastCycleAt,
});

const FORMS = [sales, onboarding, billing] as const;
type FormWorker = ReturnType<typeof formWorker<any>>;

// Contact sync fixtures.
const CONTACT_MS = 120_000;
const contactEnv = () => onboardingEnv({ CONTACT_STRIPE_SYNC: "true" });
const uid = (n: number) => `dfwsc-client-${ONB_FORM_ID}-${n}`;
const card = (n: number, phone: string) =>
  `${["BEGIN:VCARD", "VERSION:3.0", `UID:${uid(n)}`, "FN:Ophelia Quartermaine", "EMAIL;TYPE=WORK:ap@zephyrine.example", `TEL;TYPE=WORK:${phone}`, "REV:20261101T100000Z", "END:VCARD"].join("\r\n")}\r\n`;
const putCard = (fake: FakeOnboardingNextcloud, n: number, phone = "+1 214 555 0199") =>
  fake.addCard(`${uid(n)}.vcf`, card(n, phone));

async function addSubmissionWithCard(n: number, extra: Record<string, unknown> = {}) {
  await db.insert(clientOnboardingSubmissions).values({
    formId: ONB_FORM_ID,
    submissionId: n,
    status: "completed",
    contactStatus: "created",
    contactUid: uid(n),
    projectCode: `CP-00${n}`,
    ...extra,
  });
}

/** A link made the way another process (the backfill script) makes it: rows only, no kick. */
async function linkClient(n: number) {
  await addSubmissionWithCard(n);
  await db.insert(billingCustomers).values({
    clientCode: `CP-00${n}`,
    company: "Zephyrine Widgets LLC",
    email: `x${n}@zephyrine.example`,
    stripeCustomerId: `cus_${n}`,
    source: "matched",
  });
}

const contactCycle = () => runContactStripeSyncCycle({ logger, env: contactEnv() });
const token = async () => (await db.select().from(contactStripeSyncBooks))[0]?.syncToken;

/** One linked, baselined card. */
async function contactFake() {
  const fake = new FakeOnboardingNextcloud();
  vi.stubGlobal("fetch", vi.fn(fake.fetch));
  await linkClient(1);
  putCard(fake, 1);
  expect(await contactCycle()).toMatchObject({ status: "ok", baselined: 1 });
  return fake;
}

/** The same, with the poller running and its boot cycle done. */
async function contactPoller() {
  const fake = await contactFake();
  instrument(fake);
  started(startContactStripeSync(logger, contactEnv()));
  await settle();
  return fake;
}

// ── Setup ────────────────────────────────────────────────────────────────────

async function wipe() {
  for (const table of [
    salesLeadSubmissions,
    salesLeadSyncState,
    contactStripeSyncCards,
    contactStripeSyncBooks,
    clientOnboardingSubmissions,
    clientOnboardingSyncState,
    billingRequestSubmissions,
    billingRequestSyncState,
    billingSnapshots,
    billingCustomers,
    portalMirrorRows,
    portalMirrorState,
  ]) {
    await db.delete(table);
  }
}

beforeEach(async () => {
  await wipe();
  await db.insert(billingCustomers).values({
    clientCode: "CP-004",
    company: "Emmut Properties Corp",
    email: "ap@emmut.example",
    stripeCustomerId: "cus_emmut",
    source: "created",
  });
  resetSalesLeadSyncStateForTests();
  resetClientOnboardingStateForTests();
  resetBillingRequestsStateForTests();
  resetContactStripeSyncStateForTests();
  resetNextcloudBreakerForTests();
  resetCircuitBreakersForTests();
  fakeInvoicing.reset();
  customers.list.mockReset().mockResolvedValue({ data: [{ id: "cus_1" }] });
  customers.update.mockReset().mockResolvedValue({ id: "cus_1" });
  lines = [];
  Object.assign(count, { http: 0, sql: 0, busy: 0, cycles: 0, activity: 0 });
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval", "Date"] });
  spyOnSql();
});

afterEach(async () => {
  await stopAll();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetNextcloudBreakerForTests();
});

/** The contact budgets and busy cycles do not link CP-004, which has no card. */
const dropSeedCustomer = () =>
  db.delete(billingCustomers).where(eq(billingCustomers.clientCode, "CP-004"));

// ── Budgets ──────────────────────────────────────────────────────────────────

describe("idle budgets", () => {
  for (const worker of FORMS as readonly FormWorker[]) {
    it(`${worker.name}: 1 request and 2 statements per idle cycle; a busy cycle still works`, async () => {
      vi.restoreAllMocks(); // measureIdle counts the statements itself
      const fake = worker.make();
      const fetchMock = stubCountedFetch(fake);
      const env = worker.env();
      await worker.run(env);
      await worker.run(env);
      checkIdleBudget(
        await measureIdle({ worker: worker.name, fetchMock, cycle: () => worker.run(env) }),
        { http: 1, db: 2 }
      );

      worker.add(fake, 5);
      expect(await worker.run(env)).toMatchObject({ status: "ok", completed: 1 });
      expect((await worker.row(5)).status).toBe("completed");
    });
  }

  it("contact sync: 1 request and 6 statements per idle cycle; a busy cycle still pushes", async () => {
    await dropSeedCustomer();
    vi.restoreAllMocks();
    const fake = await contactFake();
    const fetchMock = stubCountedFetch(fake);
    await contactCycle();
    checkIdleBudget(await measureIdle({ worker: "contact sync", fetchMock, cycle: contactCycle }), {
      http: 1,
      db: 6,
    });

    putCard(fake, 1, "+1 972 555 0100");
    expect(await contactCycle()).toMatchObject({ status: "ok", pushed: 1 });
    expect(customers.update).toHaveBeenCalledTimes(1);
  });

  it("contact sync: a second idle cycle lists no address book and writes no token", async () => {
    await dropSeedCustomer();
    vi.restoreAllMocks(); // the statements are recorded by the spy below
    const fake = await contactFake();
    await contactCycle();
    const statements: string[] = [];
    const counted = Client.prototype.query as (...args: unknown[]) => unknown;
    vi.spyOn(Client.prototype, "query").mockImplementation(function (
      this: Client,
      ...args: unknown[]
    ) {
      statements.push(typeof args[0] === "string" ? args[0] : (args[0] as { text: string }).text);
      return counted.apply(this, args);
    } as never);
    const before = fake.requests.length;
    await contactCycle();
    expect(fake.requests.slice(before).map((r) => r.method)).toEqual(["REPORT"]);
    expect(statements.filter((s) => /insert into "contact_stripe_sync_books"/i.test(s))).toEqual(
      []
    );
  });
});

// ── A simulated idle day ─────────────────────────────────────────────────────

async function idleDay(name: string, intervalMs: number, target: number) {
  await executed(60, intervalMs); // warm up to the cap
  const ran = await executed(DAY_MS / intervalMs, intervalMs);
  const skipped = await untilSkipped(intervalMs);
  if (IDLE_BUDGET_REPORT) {
    process.stdout.write(
      `${JSON.stringify({ worker: name, ticksPerDay: DAY_MS / intervalMs, cyclesPerDay: ran, skippedTick: skipped })}\n`
    );
    return;
  }
  expect(ran).toBeGreaterThanOrEqual(target);
  expect(ran).toBeLessThanOrEqual(target + 1);
  expect(skipped?.http).toBe(0);
  expect(skipped?.sql).toBeLessThanOrEqual(1);
}

describe("a simulated idle day", () => {
  for (const worker of FORMS as readonly FormWorker[]) {
    it(`${worker.name}: 48 cycles a day at the 30 minute cap; a skipped tick is one statement`, async () => {
      instrument(worker.make());
      await worker.boot(worker.env());
      await idleDay(worker.name, worker.intervalMs, 48);
    }, 120_000);

    it(`${worker.name}: without a webhook secret every tick runs, as today`, async () => {
      instrument(worker.make());
      await worker.boot(worker.env({ [worker.secretVar]: undefined }));
      expect(await executed(40, worker.intervalMs)).toBe(40);
    });
  }

  it("contact sync: every tick runs, as today: 720 cycles a day", async () => {
    await dropSeedCustomer();
    await contactPoller();
    const ran = await executed(DAY_MS / CONTACT_MS, CONTACT_MS);
    if (IDLE_BUDGET_REPORT) {
      process.stdout.write(
        `${JSON.stringify({ worker: "contact sync", ticksPerDay: DAY_MS / CONTACT_MS, cyclesPerDay: ran })}\n`
      );
      return;
    }
    expect(ran).toBe(720);
  }, 120_000);

  it("a cap of 0 keeps today's schedule", async () => {
    instrument(sales.make());
    await sales.boot(sales.env({ NEXTCLOUD_FORMS_IDLE_MAX_INTERVAL_MS: "0" }));
    expect(await executed(30, sales.intervalMs)).toBe(30);
  });

  it("an invalid cap warns once, starts the worker and uses the default", async () => {
    instrument(sales.make());
    await sales.boot(sales.env({ NEXTCLOUD_FORMS_IDLE_MAX_INTERVAL_MS: "soon" }));
    expect(warnings("NEXTCLOUD_FORMS_IDLE_MAX_INTERVAL_MS")).toHaveLength(1);
    expect(await untilSkipped(sales.intervalMs)).not.toBeNull();
  });

  it("a webhook, a contact-form kick and a non-ok result each return to the base interval", async () => {
    const fake = sales.make();
    let fail = false;
    instrument({
      fetch: async (input, init) =>
        fail ? new Response("", { status: 500 }) : fake.fetch(input, init),
    });
    await sales.boot(sales.env());
    const backedOff = async () => {
      await executed(40, sales.intervalMs);
      expect(await untilSkipped(sales.intervalMs)).not.toBeNull();
    };

    await backedOff();
    getSalesLeadWebhook()?.trigger();
    await settle();
    expect(await executed(3, sales.intervalMs)).toBe(3);

    await backedOff();
    triggerSalesLeadSync();
    await settle();
    expect(await executed(3, sales.intervalMs)).toBe(3);

    await backedOff();
    fail = true;
    // The next cycle that runs gets a 500.
    const before = count.cycles;
    while (count.cycles === before) await tick(sales.intervalMs);
    fail = false;
    resetNextcloudBreakerForTests();
    expect(await executed(3, sales.intervalMs)).toBe(3);
  });

  for (const [name, webhook] of [
    ["client onboarding", getClientOnboardingWebhook],
    ["billing requests", getBillingRequestsWebhook],
  ] as const) {
    it(`${name}: a webhook returns to the base interval`, async () => {
      const worker = [onboarding, billing].find((w) => w.name === name) as FormWorker;
      instrument(worker.make());
      await worker.boot(worker.env());
      await executed(30, worker.intervalMs);
      expect(await untilSkipped(worker.intervalMs)).not.toBeNull();
      webhook()?.trigger();
      await settle();
      expect(await executed(3, worker.intervalMs)).toBe(3);
    });
  }
});

// ── Work that must not wait for the backoff ──────────────────────────────────

describe("work is not lost while backed off", () => {
  for (const worker of FORMS as readonly FormWorker[]) {
    it(`${worker.name}: a row set back to pending by SQL runs on the next tick`, async () => {
      const fake = worker.make();
      instrument(fake);
      await worker.boot(worker.env());
      worker.add(fake, 5);
      await worker.insert(5, { status: "failed" });
      await executed(30, worker.intervalMs);
      expect(await untilSkipped(worker.intervalMs)).not.toBeNull();

      // The runbook's retry: no webhook, no kick.
      await db
        .update(worker.table)
        .set({ status: "pending", attempts: 0, nextAttemptAt: sql`now()` })
        .where(eq(worker.table.submissionId, 5));
      vi.advanceTimersByTime(worker.intervalMs);
      await vi.waitFor(async () => expect((await worker.row(5)).status).not.toBe("pending"), {
        timeout: 10_000,
      });
    });

    it(`${worker.name}: an id found but inserted by another instance is not an idle cycle`, async () => {
      const fake = worker.make();
      instrument(fake);
      const env = worker.env();
      await worker.run(env);
      worker.add(fake, 5);
      // The other instance records the id after this cycle read its highest known one.
      instrument(fake, async (input) => {
        if (new URL(String(input)).pathname.endsWith("/submissions")) {
          await worker.insert(5, { status: "completed" }).onConflictDoNothing();
        }
      });
      expect(await worker.run(env)).toMatchObject({ status: "ok", discovered: 0, idle: false });
    });
  }

  for (const worker of FORMS as readonly FormWorker[]) {
    it(`${worker.name}: an expired lease is reclaimed by a skipped tick's probe`, async () => {
      const fake = worker.make();
      instrument(fake);
      await worker.boot(worker.env());
      worker.add(fake, 5);
      await worker.insert(5, { status: "failed" });
      await executed(30, worker.intervalMs);
      expect(await untilSkipped(worker.intervalMs)).not.toBeNull();

      // Another process claimed the row and died.
      await db
        .update(worker.table)
        .set({
          status: "pending",
          claimToken: "00000000-0000-0000-0000-000000000000",
          claimedAt: sql`now() - interval '11 minutes'`,
          nextAttemptAt: sql`now() - interval '11 minutes'`,
        })
        .where(eq(worker.table.submissionId, 5));
      vi.advanceTimersByTime(worker.intervalMs);
      await vi.waitFor(async () => expect((await worker.row(5)).status).not.toBe("pending"), {
        timeout: 10_000,
      });
    });

    it(`${worker.name}: the discovery query reads one row per part, however long the history`, async () => {
      const fake = worker.make();
      instrument(fake);
      const env = worker.env();
      await worker.run(env);
      await db.insert(worker.table).values(
        Array.from({ length: 5000 }, (_, i) => ({
          formId: worker.formId,
          submissionId: i + 1,
          status: "completed",
        })) as never
      );
      await pool.query(`ANALYZE ${getTableName(worker.table)}`);
      vi.restoreAllMocks(); // the statement is captured by the spy below
      const spy = vi.spyOn(Client.prototype, "query");
      await worker.run(env);
      const statements = spy.mock.calls.map((call) => {
        const [first, second] = call as unknown[];
        return typeof first === "string"
          ? { text: first, values: second }
          : { text: (first as { text: string }).text, values: second };
      });
      spy.mockRestore();
      const discovery = statements.filter((s) => /max\(/i.test(s.text));
      expect(discovery).toHaveLength(1);
      const { rows } = await pool.query(
        `EXPLAIN (ANALYZE, FORMAT JSON) ${discovery[0].text}`,
        discovery[0].values as unknown[]
      );
      const nodes: Record<string, number>[] = [];
      const walk = (node: Record<string, unknown>) => {
        nodes.push(node as Record<string, number>);
        for (const child of (node.Plans ?? []) as Record<string, unknown>[]) walk(child);
      };
      walk(rows[0]["QUERY PLAN"][0].Plan);
      const read = Math.max(
        ...nodes.map((n) => n["Actual Rows"] + (n["Rows Removed by Filter"] ?? 0))
      );
      expect(read, JSON.stringify(rows[0]["QUERY PLAN"])).toBeLessThanOrEqual(1);
    });
  }

  it("billing requests: a results table that cannot be provisioned is not an idle cycle", async () => {
    const fake = billing.make();
    instrument({
      fetch: async (input, init) =>
        String(input).includes("/apps/tables/")
          ? new Response("{}", { status: 404 })
          : fake.fetch(input, init),
    });
    await billing.boot(billing.env());
    expect(warnings("").length + lines.filter((l) => l.level === "error").length).toBeGreaterThan(
      0
    );
    expect(await executed(30, billing.intervalMs)).toBe(30);
  });

  it("a pending row with a later attempt time never backs off", async () => {
    instrument(sales.make());
    await sales.boot(sales.env());
    await sales.insert(5, { status: "pending", nextAttemptAt: new Date(Date.now() + DAY_MS) });
    expect(await executed(40, sales.intervalMs)).toBe(40);
  });

  it("an expired lease is reclaimed", async () => {
    const fake = sales.make();
    instrument(fake);
    const env = sales.env();
    await sales.run(env);
    sales.add(fake, 5);
    await sales.insert(5, {
      status: "pending",
      claimToken: "00000000-0000-0000-0000-000000000000",
      claimedAt: sql`now() - interval '11 minutes'`,
    });
    expect(await sales.run(env)).toMatchObject({ status: "ok", completed: 1 });
  });

  it("contact sync: a book cached as writable that turns read-only gets no Stripe write", async () => {
    await dropSeedCustomer();
    const fake = await contactFake();
    let readOnly = false;
    const requests: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn<Fetch>(async (input, init) => {
        requests.push(init?.method ?? "GET");
        const res = await fake.fetch(input, init);
        if (!readOnly || init?.method !== "PROPFIND") return res;
        const body = await res.text();
        return new Response(body.replaceAll("<d:privilege><d:write-content/></d:privilege>", ""), {
          status: res.status,
        });
      })
    );
    await contactCycle();
    requests.length = 0;
    await contactCycle();
    expect(requests).toEqual(["REPORT"]); // cached

    readOnly = true;
    putCard(fake, 1, "+1 972 555 0100");
    const before = await token();
    expect(await contactCycle()).toMatchObject({ status: "read_only", pushed: 0 });
    expect(customers.update).not.toHaveBeenCalled();
    expect(await token()).toBe(before);
    // A read-only book is never cached: it is listed again, and the change is still there.
    requests.length = 0;
    expect(await contactCycle()).toMatchObject({ status: "read_only" });
    expect(requests).toEqual(["PROPFIND"]);

    readOnly = false;
    expect(await contactCycle()).toMatchObject({ status: "ok", pushed: 1 });
  });

  it("contact sync: a read-only book's new token is not stored from a cached answer", async () => {
    await dropSeedCustomer();
    const fake = await contactFake();
    let readOnly = false;
    vi.stubGlobal(
      "fetch",
      vi.fn<Fetch>(async (input, init) => {
        const res = await fake.fetch(input, init);
        if (!readOnly) return res;
        const body = await res.text();
        return new Response(
          body
            .replaceAll("<d:privilege><d:write-content/></d:privilege>", "")
            // No card in the delta, but the token has moved.
            .replace(/sync\/\d+<\/d:sync-token>/, "sync/999999</d:sync-token>"),
          { status: res.status }
        );
      })
    );
    await contactCycle();
    const before = await token();
    readOnly = true;
    expect(await contactCycle()).toMatchObject({ status: "read_only" });
    expect(await token()).toBe(before);
  });
});

// ── Missed-webhook warning ───────────────────────────────────────────────────

describe("missed webhook warning", () => {
  const nowSeconds = () => Math.floor(Date.now() / 1000);

  it("warns once, with ids only, for an old submission the timer finds; then stays at base", async () => {
    const fake = sales.make();
    instrument(fake);
    await sales.boot(sales.env());

    // The fake stamps a submission with its id, in seconds: 5 is old, "now" is fresh.
    sales.add(fake, 5);
    await tick(sales.intervalMs);
    expect(warnings(LATE)).toHaveLength(1);
    expect(warnings(LATE)[0].text).toContain('"submissionIds":[5]');
    expect(warnings(LATE)[0].text).not.toMatch(/zephyrine|ophelia/i);

    sales.add(fake, nowSeconds());
    await tick(sales.intervalMs);
    expect(warnings(LATE)).toHaveLength(1);
    expect(await executed(30, sales.intervalMs)).toBe(30); // suspended

    getSalesLeadWebhook()?.trigger();
    await settle();
    await executed(30, sales.intervalMs);
    expect(await untilSkipped(sales.intervalMs)).not.toBeNull();
  });

  it("the suspension ends after 24 hours", async () => {
    const fake = sales.make();
    instrument(fake);
    await sales.boot(sales.env());
    sales.add(fake, 5);
    await tick(sales.intervalMs);
    expect(await executed(30, sales.intervalMs)).toBe(30);
    vi.setSystemTime(Date.now() + DAY_MS);
    await executed(30, sales.intervalMs);
    expect(await untilSkipped(sales.intervalMs)).not.toBeNull();
  });

  it("never warns for boot, a kick or a webhook, or without a secret", async () => {
    const fake = sales.make();
    instrument(fake);
    const env = sales.env();
    await sales.run(env);
    sales.add(fake, 5);
    await sales.boot(env);
    sales.add(fake, 6);
    triggerSalesLeadSync();
    await vi.waitFor(async () => expect((await sales.row(6))?.status).toBe("completed"), {
      timeout: 10_000,
      interval: 100,
    });
    await settle();
    sales.add(fake, 7);
    getSalesLeadWebhook()?.trigger();
    await settle();
    await stopAll();
    await sales.boot(sales.env({ SALES_LEAD_WEBHOOK_SECRET: undefined }));
    sales.add(fake, 8);
    await tick(sales.intervalMs);
    expect((await sales.row(8))?.status).toBe("completed");
    expect(warnings(LATE)).toHaveLength(0);
  });
});
