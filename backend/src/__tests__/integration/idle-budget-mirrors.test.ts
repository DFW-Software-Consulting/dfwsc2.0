// What one idle tick of the portal mirror, the billing refresh plus mirror and the Stripe id
// write-back may cost, and that a tick with work still does it. See helpers/idle-budget.ts
// (IDLE_BUDGET_REPORT=1 prints the counts instead of asserting).
import { eq, sql } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest";

vi.mock("../../lib/stripe", async () => {
  const { fakeStripe } = await import("../helpers/fake-stripe-billing");
  return { stripe: fakeStripe.stripe };
});

import { db, pool } from "../../db/client";
import {
  billingCustomers,
  billingSnapshots,
  clientOnboardingSubmissions,
  clients,
  portalMirrorRows,
  portalMirrorState,
  stripeIdWritebacks,
} from "../../db/schema";
import {
  resetBillingMirrorStateForTests,
  runBillingMirrorCycle,
} from "../../lib/billing-mirror-sync";
import {
  markCustomerDirty,
  resetBillingSnapshotStateForTests,
  runBillingRefresh,
} from "../../lib/billing-snapshot";
import { resetCircuitBreakersForTests } from "../../lib/circuit-breakers";
import { resetNextcloudBreakerForTests } from "../../lib/nextcloud";
import { resetPortalMirrorStateForTests, runPortalMirrorCycle } from "../../lib/portal-mirror-sync";
import {
  resetStripeIdWritebackStateForTests,
  runStripeIdWritebackCycle,
} from "../../lib/stripe-id-writeback-sync";
import { paidInvoice, sub } from "../helpers/billing-fixtures";
import {
  FakeOnboardingNextcloud,
  ONB_FORM_ID,
  onboardingEnv,
} from "../helpers/fake-nextcloud-onboarding";
import { FakeTablesNextcloud, mirrorEnv } from "../helpers/fake-nextcloud-tables";
import { fakeStripe } from "../helpers/fake-stripe-billing";
import {
  checkIdleBudget,
  IDLE_BUDGET_REPORT,
  measureIdle,
  stubCountedFetch,
} from "../helpers/idle-budget";

const logger = { info: vi.fn(), warn: vi.fn(), error: vi.fn() };

/** "METHOD /path" of every request since the last clear, ids replaced, API prefix cut. */
const shapes = (fetchMock: Mock) =>
  fetchMock.mock.calls.map(([input, init]) => {
    const path = new URL(String(input)).pathname.replace("/index.php/apps/tables/api/1", "");
    return `${(init as RequestInit | undefined)?.method ?? "GET"} ${path.replace(/\/\d+(?=\/|$)/g, "/N")}`;
  });

const wipe = async () => {
  await db.delete(portalMirrorRows);
  await db.delete(portalMirrorState);
  await db.delete(stripeIdWritebacks);
  await db.delete(clientOnboardingSubmissions);
  await db.delete(billingSnapshots);
  await db.delete(billingCustomers);
  await db.delete(clients);
};

beforeEach(async () => {
  await wipe();
  fakeStripe.reset();
  resetPortalMirrorStateForTests();
  resetBillingMirrorStateForTests();
  resetBillingSnapshotStateForTests();
  resetStripeIdWritebackStateForTests();
  resetCircuitBreakersForTests();
  resetNextcloudBreakerForTests();
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await wipe();
});

const addBillingCustomer = () =>
  db.insert(billingCustomers).values({
    clientCode: "CP-001",
    company: "Acme Corp",
    email: "cp-001@example.com",
    stripeCustomerId: "cus_1",
    source: "created",
  });

// A budget is a maximum, so a counter that sees nothing would pass every one of them.
describe("the budget helper", () => {
  const measure = (fetchMock: ReturnType<typeof stubCountedFetch>) =>
    measureIdle({ worker: "helper", fetchMock, cycle: async () => ({ status: "ok" }) });

  it("counts nothing for a cycle that does nothing", async () => {
    const measured = await measure(stubCountedFetch(new FakeTablesNextcloud()));
    expect(measured).toMatchObject({ httpPerCycle: 0, dbPerCycle: 0 });
  });

  it("refuses to measure when statements bypass its SQL counter", async () => {
    const fetchMock = stubCountedFetch(new FakeTablesNextcloud());
    const bypass = vi.spyOn(pool, "query").mockImplementation((async () => ({
      rows: [],
    })) as never);
    try {
      await expect(measure(fetchMock)).rejects.toThrow(/SQL counter/);
    } finally {
      bypass.mockRestore();
    }
  });

  it("refuses to measure when requests bypass its HTTP counter", async () => {
    const fetchMock = stubCountedFetch(new FakeTablesNextcloud());
    vi.stubGlobal("fetch", async () => new Response(null));
    await expect(measure(fetchMock)).rejects.toThrow(/HTTP counter/);
  });
});

describe("portal mirror", () => {
  it("costs nothing on an idle tick, and still writes a change nobody kicked", async () => {
    await db.insert(clients).values({
      id: "idle-client",
      name: "Acme",
      email: "idle@example.com",
      workspace: "client_portal",
      status: "active",
    });
    const fake = new FakeTablesNextcloud();
    const fetchMock = stubCountedFetch(fake);
    const cycle = () => runPortalMirrorCycle({ logger, env: mirrorEnv(), minGapMs: 0 });
    expect((await cycle()).created).toBe(1);
    // Age past the 5 minute overlap, as after a quiet hour.
    await db.execute(sql`UPDATE clients SET updated_at = now() - interval '2 hours'`);
    await db.execute(sql`UPDATE portal_mirror_rows SET synced_at = now() - interval '1 hour'`);

    checkIdleBudget(await measureIdle({ worker: "portal-mirror", fetchMock, cycle }), {
      http: 0,
      db: 1,
    });
    if (IDLE_BUDGET_REPORT) return;

    await db.update(clients).set({ name: "Acme Two" }).where(eq(clients.id, "idle-client"));
    fetchMock.mockClear();
    expect(await cycle()).toMatchObject({ status: "ok", updated: 1 });
    expect(shapes(fetchMock)).toEqual(["GET /tables/N/columns", "PUT /rows/N"]);

    // A restart takes the full path: columns, then the reconcile's row listing.
    resetPortalMirrorStateForTests();
    fetchMock.mockClear();
    expect((await cycle()).reconciled).toBe(true);
    expect(shapes(fetchMock).slice(0, 3)).toEqual([
      "GET /tables/N/columns",
      "GET /tables/N/shares",
      "GET /tables/N/rows",
    ]);
  });
});

describe("billing refresh and mirror", () => {
  it("costs no Nextcloud or Stripe call on an idle tick, and still writes a change", async () => {
    await addBillingCustomer();
    fakeStripe.set("cus_1", { subscriptions: [sub({ id: "sub_a" })] });
    const fake = new FakeTablesNextcloud();
    const fetchMock = stubCountedFetch(fake);
    const env = mirrorEnv({ BILLING_MIRROR: "true" });
    const mirror = () => runBillingMirrorCycle({ logger, env, minGapMs: 0 });
    const tick = async () => {
      const refresh = await runBillingRefresh({ logger, all: false, gapMs: 0 });
      return refresh.status === "ok" ? mirror() : refresh;
    };
    await runBillingRefresh({ logger, all: true, gapMs: 0 });
    expect((await mirror()).created).toBe(1);

    fakeStripe.calls = [];
    checkIdleBudget(
      await measureIdle({ worker: "billing-refresh-mirror", fetchMock, cycle: tick }),
      { http: 0, db: 2 }
    );
    expect(fakeStripe.calls).toHaveLength(0);
    if (IDLE_BUDGET_REPORT) return;

    fakeStripe.set("cus_1", {
      subscriptions: [sub({ id: "sub_a" })],
      invoices: [paidInvoice("in_1", "sub_a", 150000, 3)],
    });
    await markCustomerDirty("cus_1");
    fetchMock.mockClear();
    expect(await tick()).toMatchObject({ status: "ok", updated: 1 });
    expect(shapes(fetchMock)).toEqual(["GET /tables/N/columns", "PUT /rows/N"]);

    resetBillingMirrorStateForTests();
    fetchMock.mockClear();
    expect((await mirror()).reconciled).toBe(true);
    expect(shapes(fetchMock).slice(0, 3)).toEqual([
      "GET /tables/N/columns",
      "GET /tables/N/shares",
      "GET /tables/N/rows",
    ]);
  });
});

describe("Stripe id write-back", () => {
  it("costs no Nextcloud call on an idle tick, and still writes a new link", async () => {
    await addBillingCustomer();
    await db.insert(clientOnboardingSubmissions).values({
      formId: ONB_FORM_ID,
      submissionId: 5,
      status: "completed",
      contactStatus: "created",
      contactUid: `dfwsc-client-${ONB_FORM_ID}-5`,
      projectCode: "CP-001",
      tableRowId: null,
      billingStatus: "linked",
      billingCustomerId: "cus_1",
    });
    const fake = new FakeOnboardingNextcloud();
    fake.addCard(
      "idle.vcf",
      `BEGIN:VCARD\r\nVERSION:3.0\r\nUID:dfwsc-client-${ONB_FORM_ID}-5\r\nFN:A\r\nEND:VCARD\r\n`
    );
    const fetchMock = stubCountedFetch(fake);
    const env = onboardingEnv({ STRIPE_ID_WRITEBACK: "true" });
    const cycle = () => runStripeIdWritebackCycle({ logger, env, minGapMs: 0 });
    await cycle();
    // Both records confirmed, however the first pass went.
    await db.execute(
      sql`UPDATE stripe_id_writebacks SET status = 'ok', attempts = 0, next_attempt_at = NULL, written_hash = desired_hash`
    );

    checkIdleBudget(await measureIdle({ worker: "stripe-id-writeback", fetchMock, cycle }), {
      http: 0,
      db: 3,
    });
    if (IDLE_BUDGET_REPORT) return;

    await db.update(billingCustomers).set({ stripeCustomerId: "cus_2" });
    fetchMock.mockClear();
    expect((await cycle()).written).toBe(2);
    const dav = "/remote.php/dav/addressbooks/users/dfwsc-admin/";
    const book = `${dav}dfwsc-sales_shared_by_messyginger0804/`;
    expect(shapes(fetchMock)).toEqual([
      "GET /tables/N/columns",
      "GET /tables/N/rows",
      "PUT /rows/N",
      "GET /rows/N",
      `PROPFIND ${dav}`,
      `REPORT ${book}`,
      `PUT ${book}idle.vcf`,
    ]);
  });
});
