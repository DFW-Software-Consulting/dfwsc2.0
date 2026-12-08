import { vi } from "vitest";

// Mock Stripe before importing anything else
vi.mock("../../lib/stripe", () => ({
  stripe: {
    webhooks: {
      constructEvent: vi.fn(),
    },
    accounts: { create: vi.fn(), retrieve: vi.fn() },
    accountLinks: { create: vi.fn() },
    charges: { retrieve: vi.fn() },
  },
}));

import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { Client } from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { buildServer } from "../../app";
import { db } from "../../db/client";
import { clients, paymentLedger, webhookEvents } from "../../db/schema";
import { stripe } from "../../lib/stripe";

const mockConstructEvent = stripe.webhooks.constructEvent as ReturnType<typeof vi.fn>;

const LOCK_WAIT_TIMEOUT_MS = 10_000;

function makeStripeEvent(type: string, dataObject: Record<string, unknown>, created: number) {
  return {
    id: `evt_${randomUUID().replace(/-/g, "")}`,
    object: "event",
    type,
    data: { object: dataObject },
    livemode: false,
    pending_webhooks: 0,
    request: null,
    created,
  };
}

// Polls pg_stat_activity until some backend is blocked by the lock-holding connection.
async function waitForLockWaiter(observer: Client, blockerPid: number): Promise<void> {
  const deadline = Date.now() + LOCK_WAIT_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const { rows } = await observer.query(
      `SELECT count(*)::int AS waiting FROM pg_stat_activity
       WHERE datname = current_database() AND $1::int = ANY (pg_blocking_pids(pid))`,
      [blockerPid]
    );
    if (rows[0].waiting > 0) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error(
    `Timed out after ${LOCK_WAIT_TIMEOUT_MS}ms waiting for the webhook request to block on the ledger row lock`
  );
}

describe("ledger status update under concurrent writers", () => {
  let app: any;
  let clientId: string;
  const ledgerIds: string[] = [];
  const eventIds: string[] = [];
  let blocker: Client;
  let observer: Client;
  let blockerPid: number;

  beforeAll(async () => {
    process.env.STRIPE_SECRET_KEY = "sk_test_1234567890";
    process.env.STRIPE_WEBHOOK_SECRET = "whsec_test1234567890";
    process.env.FRONTEND_ORIGIN = "http://localhost:5173";
    process.env.SMTP_HOST = process.env.SMTP_HOST ?? "mailhog";
    process.env.SMTP_PORT = process.env.SMTP_PORT ?? "1025";
    process.env.SMTP_USER = process.env.SMTP_USER ?? "test";
    process.env.SMTP_PASS = process.env.SMTP_PASS ?? "test";
    app = await buildServer();

    clientId = randomUUID();
    await db.insert(clients).values({
      id: clientId,
      name: "Ledger Lock Client",
      email: `ledger-lock-${clientId}@example.com`,
      status: "active",
      stripeAccountId: `acct_${randomUUID().replace(/-/g, "").slice(0, 16)}`,
    });
  });

  afterAll(async () => {
    // Ledger rows cascade-delete with the client.
    if (clientId) await db.delete(clients).where(eq(clients.id, clientId));
    if (app) await app.close();
  });

  beforeEach(async () => {
    vi.clearAllMocks();
    blocker = new Client({ connectionString: process.env.DATABASE_URL });
    observer = new Client({ connectionString: process.env.DATABASE_URL });
    await blocker.connect();
    await observer.connect();
    blockerPid = (await blocker.query("SELECT pg_backend_pid() AS pid")).rows[0].pid;
  });

  afterEach(async () => {
    await blocker.query("ROLLBACK").catch(() => undefined);
    await blocker.end();
    await observer.end();
    for (const id of ledgerIds.splice(0)) {
      await db.delete(paymentLedger).where(eq(paymentLedger.id, id));
    }
    for (const id of eventIds.splice(0)) {
      await db.delete(webhookEvents).where(eq(webhookEvents.stripeEventId, id));
    }
  });

  async function seedLedgerRow() {
    const id = randomUUID();
    const suffix = randomUUID().replace(/-/g, "");
    const sessionId = `cs_test_${suffix}`;
    await db.insert(paymentLedger).values({
      id,
      idempotencyKey: `idem_${suffix}`,
      connectedAccountId: "acct_ledger_lock_test",
      stripeSessionId: sessionId,
      stripePaymentIntentId: null,
      clientId,
      source: "checkout",
      status: "created",
      baseAmountCents: 5000,
      totalAmountCents: 5150,
      feeAmountCents: 150,
      currency: "usd",
      lastStripeEventCreatedAt: null,
    });
    ledgerIds.push(id);
    return { id, sessionId, paymentIntentId: `pi_${suffix}` };
  }

  async function getRow(id: string) {
    const [row] = await db.select().from(paymentLedger).where(eq(paymentLedger.id, id));
    return row;
  }

  function sendPaid(row: { sessionId: string; paymentIntentId: string }, created: number) {
    const event = makeStripeEvent(
      "checkout.session.completed",
      { id: row.sessionId, payment_status: "paid", payment_intent: row.paymentIntentId },
      created
    );
    eventIds.push(event.id);
    mockConstructEvent.mockReturnValueOnce(event);
    return app.inject({
      method: "POST",
      url: "/api/v1/webhooks/stripe",
      body: JSON.stringify(event),
      headers: { "content-type": "application/json", "stripe-signature": "sig_test" },
    });
  }

  it("does not overwrite a newer state written by a concurrent transaction", async () => {
    const row = await seedLedgerRow();
    const t1 = Math.floor(Date.now() / 1000);
    const t2 = t1 + 60;

    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM payment_ledger WHERE id = $1 FOR UPDATE", [row.id]);

    const pending = sendPaid(row, t1);
    await waitForLockWaiter(observer, blockerPid);

    await blocker.query(
      `UPDATE payment_ledger
       SET status = 'refunded', refunded_amount_cents = 5150, last_stripe_event_created_at = $2
       WHERE id = $1`,
      [row.id, t2]
    );
    await blocker.query("COMMIT");

    const response = await pending;
    expect(response.statusCode).toBe(200);

    const after = await getRow(row.id);
    expect(after.status).toBe("refunded");
    expect(after.lastStripeEventCreatedAt).toBe(t2);
    expect(after.refundedAmountCents).toBe(5150);
  });

  it("completes the update once the other transaction releases the row unchanged", async () => {
    const row = await seedLedgerRow();
    const t1 = Math.floor(Date.now() / 1000);

    await blocker.query("BEGIN");
    await blocker.query("SELECT id FROM payment_ledger WHERE id = $1 FOR UPDATE", [row.id]);

    const pending = sendPaid(row, t1);
    await waitForLockWaiter(observer, blockerPid);
    await blocker.query("COMMIT");

    const response = await pending;
    expect(response.statusCode).toBe(200);

    const after = await getRow(row.id);
    expect(after.status).toBe("paid");
    expect(after.lastStripeEventCreatedAt).toBe(t1);
    expect(after.stripePaymentIntentId).toBe(row.paymentIntentId);
  });
});
