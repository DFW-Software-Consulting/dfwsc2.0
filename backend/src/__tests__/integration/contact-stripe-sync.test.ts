import { eq } from "drizzle-orm";
import type { PoolClient } from "pg";
import Stripe from "stripe";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { db, pool } from "../../db/client";
import {
  billingCustomers,
  clientOnboardingSubmissions,
  clientOnboardingSyncState,
  contactStripeSyncBooks,
  contactStripeSyncCards,
} from "../../db/schema";
import {
  resetClientOnboardingStateForTests,
  runClientOnboardingCycle,
} from "../../lib/client-onboarding-sync";
import {
  combinedHash,
  countryCode,
  fieldHashes,
  mapCardToStripe,
} from "../../lib/contact-stripe-fields";
import {
  resetCardBaseline,
  resetContactStripeSyncStateForTests,
  runContactStripeSyncCycle,
  startContactStripeSync,
} from "../../lib/contact-stripe-sync";
import { resetNextcloudBreakerForTests } from "../../lib/nextcloud";
import { stripe } from "../../lib/stripe";
import {
  resetStripeIdWritebackStateForTests,
  runStripeIdWritebackCycle,
} from "../../lib/stripe-id-writeback-sync";
import {
  BILLING_EMAIL_QUESTION,
  FakeOnboardingNextcloud,
  ONB_FORM_ID,
  onboardingEnv,
} from "../helpers/fake-nextcloud-onboarding";

type Logger = Parameters<typeof runContactStripeSyncCycle>[0]["logger"];

const on = onboardingEnv({ CONTACT_STRIPE_SYNC: "true" });
const UID_A = `dfwsc-client-${ONB_FORM_ID}-5`;
const UID_B = `dfwsc-client-${ONB_FORM_ID}-6`;

let fake: FakeOnboardingNextcloud;
let lines: { level: string; text: string }[];
let update: ReturnType<typeof vi.spyOn>;
let accounts: ReturnType<typeof vi.spyOn>;

function logger(): Logger {
  const rec =
    (level: string) =>
    (...args: unknown[]) => {
      lines.push({ level, text: JSON.stringify(args) });
    };
  return { info: rec("info"), warn: rec("warn"), error: rec("error") } as unknown as Logger;
}

const cycle = (env: NodeJS.ProcessEnv = on) => runContactStripeSyncCycle({ logger: logger(), env });

function vcard(uid: string, body: string[], rev = "20261101T100000Z"): string {
  return `${["BEGIN:VCARD", "VERSION:3.0", `UID:${uid}`, ...body, `REV:${rev}`, "END:VCARD"].join("\r\n")}\r\n`;
}

const BASE = [
  "FN:Ophelia Quartermaine",
  "ORG:Zephyrine Widgets LLC",
  "EMAIL;TYPE=WORK:ap@zephyrine.example",
  "TEL;TYPE=WORK:+1 214 555 0199",
  "ADR;TYPE=WORK:;;100 Main St;Dallas;TX;75201;United States",
];
const withBase = (...replace: [prefix: string, line: string | null][]) => {
  let out = [...BASE];
  for (const [prefix, line] of replace) {
    out = out.filter((l) => !l.startsWith(prefix));
    if (line) out.push(line);
  }
  return out;
};

const putCard = (uid: string, body: string[], rev?: string) =>
  fake.addCard(`${uid}.vcf`, vcard(uid, body, rev));

async function link(submissionId: number, clientCode: string, customerId: string, table = true) {
  await db.insert(clientOnboardingSubmissions).values({
    formId: ONB_FORM_ID,
    submissionId,
    status: "completed",
    contactStatus: "created",
    contactUid: `dfwsc-client-${ONB_FORM_ID}-${submissionId}`,
    projectCode: clientCode,
    billingStatus: "linked",
    billingCustomerId: customerId,
  });
  if (table) {
    await db.insert(billingCustomers).values({
      clientCode,
      company: "Zephyrine Widgets LLC",
      email: `x${submissionId}@zephyrine.example`,
      stripeCustomerId: customerId,
      source: "matched",
    });
  }
}

const stateOf = async (uid: string) =>
  (
    await db.select().from(contactStripeSyncCards).where(eq(contactStripeSyncCards.contactUid, uid))
  )[0];
const tokenOf = async () => (await db.select().from(contactStripeSyncBooks))[0]?.syncToken ?? null;
const syncReports = () =>
  fake.requests.filter((r) => r.method === "REPORT" && r.body.includes("sync-collection"));

beforeEach(async () => {
  await db.delete(contactStripeSyncCards);
  await db.delete(contactStripeSyncBooks);
  await db.delete(clientOnboardingSubmissions);
  await db.delete(clientOnboardingSyncState);
  await db.delete(billingCustomers);
  resetNextcloudBreakerForTests();
  resetClientOnboardingStateForTests();
  resetContactStripeSyncStateForTests();
  lines = [];
  fake = new FakeOnboardingNextcloud();
  vi.stubGlobal("fetch", vi.fn(fake.fetch));
  update = vi
    .spyOn(stripe.customers, "update")
    .mockResolvedValue({ id: "cus_x" } as unknown as Stripe.Response<Stripe.Customer>);
  accounts = vi
    .spyOn(stripe.accounts, "create")
    .mockRejectedValue(new Error("the contact sync must not provision Connect accounts"));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  resetNextcloudBreakerForTests();
  resetClientOnboardingStateForTests();
});

/** One linked card, baselined by a first cycle. */
async function baselined(body: string[] = BASE) {
  await link(5, "CP-003", "cus_dash");
  putCard(UID_A, body);
  const first = await cycle();
  expect(first).toMatchObject({ status: "ok", baselined: 1, pushed: 0 });
  expect(update).not.toHaveBeenCalled();
}

describe("flag and poller", () => {
  it("is off by default: no cycle work, no poller, no Nextcloud call", async () => {
    await link(5, "CP-003", "cus_dash");
    putCard(UID_A, BASE);
    const off = onboardingEnv();
    expect(await cycle(off)).toMatchObject({ status: "disabled" });
    expect(await cycle(onboardingEnv({ CONTACT_STRIPE_SYNC: "false" }))).toMatchObject({
      status: "disabled",
    });
    expect(startContactStripeSync(logger(), off)).toBeNull();
    expect(fake.requests).toHaveLength(0);
    expect(update).not.toHaveBeenCalled();
  });

  it("starts a poller when the flag is on and stops cleanly", async () => {
    const runner = startContactStripeSync(logger(), on);
    expect(runner).not.toBeNull();
    runner?.trigger();
    await runner?.stop();
    expect(lines.some((l) => l.text.includes("Contact to Stripe sync started"))).toBe(true);
  });

  it("does not start with a bad interval or missing Nextcloud config, and says why", async () => {
    expect(
      startContactStripeSync(
        logger(),
        onboardingEnv({ CONTACT_STRIPE_SYNC: "true", CONTACT_STRIPE_SYNC_INTERVAL_MS: "5" })
      )
    ).toBeNull();
    expect(
      startContactStripeSync(
        logger(),
        onboardingEnv({ CONTACT_STRIPE_SYNC: "true", NEXTCLOUD_BASE_URL: undefined })
      )
    ).toBeNull();
    expect(lines.filter((l) => l.level === "error")).toHaveLength(2);
    expect(
      await cycle(
        onboardingEnv({ CONTACT_STRIPE_SYNC: "true", CONTACT_STRIPE_SYNC_INTERVAL_MS: "x" })
      )
    ).toMatchObject({
      status: "invalid_config",
    });
  });

  it("does nothing, and never calls Nextcloud, when no card is linked", async () => {
    putCard(UID_A, BASE);
    expect(await cycle()).toMatchObject({ status: "ok", baselined: 0, pushed: 0 });
    expect(fake.requests).toHaveLength(0);
  });
});

describe("baseline", () => {
  it("records hashes and the ETag on first sight and pushes nothing", async () => {
    await baselined();
    const state = await stateOf(UID_A);
    expect(state).toMatchObject({
      stripeCustomerId: "cus_dash",
      clientCode: "CP-003",
      lastError: null,
    });
    expect(state.baselineAt).toBeInstanceOf(Date);
    expect(state.etag).toMatch(/^"\d+"$/);
    expect(Object.keys(state.fieldHashes ?? {}).sort()).toEqual([
      "address",
      "email",
      "name",
      "phone",
    ]);
    // Hashes only, never the contact details.
    expect(JSON.stringify(state)).not.toMatch(/zephyrine|ophelia|555|Main St/i);
    expect(await tokenOf()).toMatch(/^http:\/\/sabre\.io\/ns\/sync\/\d+$/);
    expect(accounts).not.toHaveBeenCalled();
  });

  it("does not push the card's content over a hand-made Customer, then pushes later edits", async () => {
    await baselined();
    expect(await cycle()).toMatchObject({ status: "ok", pushed: 0, fullScan: false });
    putCard(UID_A, withBase(["TEL", "TEL;TYPE=WORK:+1 972 555 0100"]));
    expect(await cycle()).toMatchObject({ pushed: 1 });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("baselines a link made after the sync was already running, from the card itself", async () => {
    await baselined();
    await link(6, "CP-004", "cus_two");
    putCard(UID_B, BASE);
    // The new card was created before anyone edited it: it is in the delta and baselined.
    expect(await cycle()).toMatchObject({ baselined: 1, pushed: 0 });
    // An older card with a new link and no change since is still baselined (full scan).
    await db.delete(contactStripeSyncCards).where(eq(contactStripeSyncCards.contactUid, UID_B));
    expect(await cycle()).toMatchObject({ fullScan: true, baselined: 1, pushed: 0 });
    expect(update).not.toHaveBeenCalled();
  });

  it("resolves the link from billing_customers (backfill) before the submission's own column", async () => {
    await link(5, "CP-003", "cus_from_table");
    await db
      .update(clientOnboardingSubmissions)
      .set({ billingStatus: null, billingCustomerId: null });
    putCard(UID_A, BASE);
    expect(await cycle()).toMatchObject({ baselined: 1 });
    expect((await stateOf(UID_A)).stripeCustomerId).toBe("cus_from_table");
  });

  it("re-baselines without pushing when the card is linked to a different Customer", async () => {
    await baselined();
    await db
      .update(billingCustomers)
      .set({ stripeCustomerId: "cus_other" })
      .where(eq(billingCustomers.clientCode, "CP-003"));
    expect(await cycle()).toMatchObject({ fullScan: true, baselined: 1, pushed: 0 });
    expect((await stateOf(UID_A)).stripeCustomerId).toBe("cus_other");
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps a placeholder for a linked card that is not in the book instead of rescanning forever", async () => {
    await link(5, "CP-003", "cus_dash");
    expect(await cycle()).toMatchObject({ status: "ok", fullScan: true, baselined: 0 });
    expect(await cycle()).toMatchObject({ status: "ok", fullScan: false });
    // The card shows up later: baselined, not pushed.
    putCard(UID_A, BASE);
    expect(await cycle()).toMatchObject({ baselined: 1, pushed: 0 });
    expect(update).not.toHaveBeenCalled();
  });
});

describe("sync-token delta and fallback", () => {
  it("asks only for what changed since the stored token", async () => {
    await baselined();
    const token = await tokenOf();
    const before = syncReports().length;
    putCard(UID_A, withBase(["EMAIL", "EMAIL;TYPE=WORK:new@zephyrine.example"]));
    const outcome = await cycle();
    expect(outcome).toMatchObject({ fullScan: false, pushed: 1 });
    const report = syncReports()[before];
    expect(report.body).toContain(token as string);
    expect(report.headers.depth).toBe("0");
    expect(await tokenOf()).not.toBe(token);
  });

  it("does not touch cards the delta does not list", async () => {
    await link(5, "CP-003", "cus_a");
    await link(6, "CP-004", "cus_b");
    putCard(UID_A, BASE);
    putCard(UID_B, BASE);
    expect(await cycle()).toMatchObject({ baselined: 2 });
    putCard(UID_A, withBase(["TEL", "TEL;TYPE=WORK:+1 972 555 0100"]));
    expect(await cycle()).toMatchObject({ pushed: 1, baselined: 0 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toBe("cus_a");
  });

  it("falls back to a full scan with an ETag compare when the token is refused, and resets the token", async () => {
    await link(5, "CP-003", "cus_a");
    await link(6, "CP-004", "cus_b");
    putCard(UID_A, BASE);
    putCard(UID_B, BASE);
    await cycle();
    const old = await tokenOf();
    fake.expireSyncTokens();
    putCard(UID_A, withBase(["EMAIL", "EMAIL;TYPE=WORK:new@zephyrine.example"]));
    const outcome = await cycle();
    expect(outcome).toMatchObject({ status: "ok", fullScan: true, pushed: 1 });
    // The unchanged card was seen again but its ETag matched: no push.
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][0]).toBe("cus_a");
    const reports = syncReports();
    expect(reports.at(-2)?.body).toContain(old as string);
    expect(reports.at(-1)?.body).not.toContain("sabre.io");
    expect(await tokenOf()).not.toBe(old);
    expect(lines.some((l) => l.text.includes("sync-token rejected"))).toBe(true);
    // Back to deltas on the new token.
    expect(await cycle()).toMatchObject({ fullScan: false, pushed: 0 });
  });

  it("forgets a deleted card and baselines it again if it comes back", async () => {
    await baselined();
    fake.removeCard(`${UID_A}.vcf`);
    expect(await cycle()).toMatchObject({ status: "ok", pushed: 0 });
    expect((await stateOf(UID_A)).baselineAt).toBeNull();
    putCard(UID_A, withBase(["TEL", "TEL;TYPE=WORK:+1 972 555 0100"]));
    expect(await cycle()).toMatchObject({ baselined: 1, pushed: 0 });
    expect(update).not.toHaveBeenCalled();
  });
});

describe("pushing edits", () => {
  it("pushes only the fields that changed, with an idempotency key and no stripeAccount", async () => {
    await baselined();
    putCard(UID_A, withBase(["EMAIL", "EMAIL;TYPE=WORK:new@zephyrine.example"]));
    expect(await cycle()).toMatchObject({ pushed: 1, failed: 0 });
    expect(update).toHaveBeenCalledTimes(1);
    const [customerId, params, options] = update.mock.calls[0] as [
      string,
      Record<string, unknown>,
      Record<string, unknown>,
    ];
    expect(customerId).toBe("cus_dash");
    expect(params).toEqual({ email: "new@zephyrine.example" });
    expect(options.idempotencyKey).toMatch(/^contact-sync-[0-9a-f]{64}$/);
    expect(options).not.toHaveProperty("stripeAccount");
    expect(params).not.toHaveProperty("stripeAccount");
    const state = await stateOf(UID_A);
    expect(state.lastPushedAt).toBeInstanceOf(Date);
    expect(state.lastError).toBeNull();
    // Nothing written back to Nextcloud.
    expect(fake.writes()).toHaveLength(0);
    expect(accounts).not.toHaveBeenCalled();
    // Pushed once: the next cycle sees an unchanged ETag.
    expect(await cycle()).toMatchObject({ pushed: 0 });
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("pushes name (ORG), phone and the mapped address", async () => {
    await baselined();
    putCard(
      UID_A,
      withBase(
        ["ORG", "ORG:Zephyrine Industries"],
        ["TEL", "TEL;TYPE=WORK:+1 972 555 0100"],
        ["ADR", "ADR;TYPE=WORK:PO Box 9;Suite 4;200 Elm St;Plano;Texas;75074;USA"]
      )
    );
    await cycle();
    expect(update.mock.calls[0][1]).toEqual({
      name: "Zephyrine Industries",
      phone: "+1 972 555 0100",
      address: {
        line1: "200 Elm St",
        line2: "Suite 4, PO Box 9",
        city: "Plano",
        state: "Texas",
        postal_code: "75074",
        country: "US",
      },
    });
  });

  it("falls back to FN for the name when the card has no ORG", async () => {
    await baselined();
    putCard(UID_A, withBase(["ORG", null], ["FN", "FN:Ophelia Q"]));
    await cycle();
    expect(update.mock.calls[0][1]).toEqual({ name: "Ophelia Q" });
  });

  it("does not push when only unmapped parts of the card changed", async () => {
    await baselined();
    putCard(UID_A, [...BASE, "NOTE:call after 3pm", "TITLE:Buyer"]);
    expect(await cycle()).toMatchObject({ pushed: 0, failed: 0 });
    expect(update).not.toHaveBeenCalled();
    expect((await stateOf(UID_A)).etag).toMatch(/"/);
  });

  it("never clears a Stripe field because the card field went blank", async () => {
    await baselined();
    putCard(UID_A, withBase(["TEL", null], ["ADR", null]));
    expect(await cycle()).toMatchObject({ pushed: 0 });
    expect(update).not.toHaveBeenCalled();
    // A later edit of another field pushes only that field.
    putCard(
      UID_A,
      withBase(["TEL", null], ["ADR", null], ["EMAIL", "EMAIL;TYPE=WORK:new@zephyrine.example"])
    );
    await cycle();
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0][1]).toEqual({ email: "new@zephyrine.example" });
  });

  it("leaves an ambiguous email unchanged and logs it without the value", async () => {
    await baselined();
    putCard(
      UID_A,
      withBase(["EMAIL", null], ["TEL", "TEL;TYPE=WORK:+1 972 555 0100"]).concat([
        "EMAIL;TYPE=WORK:one@zephyrine.example",
        "EMAIL;TYPE=HOME:two@zephyrine.example",
      ])
    );
    await cycle();
    expect(update.mock.calls[0][1]).toEqual({ phone: "+1 972 555 0100" });
    const note = lines.find((l) => l.text.includes("email_ambiguous"));
    expect(note?.level).toBe("warn");
    expect(note?.text).not.toMatch(/zephyrine\.example/);
  });
});

describe("Stripe ID write-back", () => {
  it("does not echo into Stripe: the card with our URL entry is not pushed, and is not rewritten", async () => {
    resetStripeIdWritebackStateForTests();
    await baselined();
    const before = (await stateOf(UID_A)).lastHash;
    const written = await runStripeIdWritebackCycle({
      logger: logger(),
      env: { ...on, STRIPE_ID_WRITEBACK: "true" } as NodeJS.ProcessEnv,
      minGapMs: 0,
    });
    expect(written).toMatchObject({ status: "ok" });
    expect(fake.cards.get(`${UID_A}.vcf`)?.data).toContain(
      "URL:https://dashboard.stripe.com/customers/cus_dash"
    );

    // The write changed the ETag, so the sync looks at the card again: nothing mapped changed.
    expect(await cycle()).toMatchObject({ pushed: 0, failed: 0, baselined: 0 });
    expect(update).not.toHaveBeenCalled();
    expect((await stateOf(UID_A)).lastHash).toBe(before);

    // A full re-scan (token refused) sees the same: still no push, and the write-back writes nothing more.
    fake.expireSyncTokens();
    const cardWrites = fake.writes().filter((r) => r.path.includes("addressbooks")).length;
    expect(await cycle()).toMatchObject({ pushed: 0, failed: 0 });
    await runStripeIdWritebackCycle({
      logger: logger(),
      env: { ...on, STRIPE_ID_WRITEBACK: "true" } as NodeJS.ProcessEnv,
      minGapMs: 0,
    });
    expect(update).not.toHaveBeenCalled();
    expect(fake.writes().filter((r) => r.path.includes("addressbooks"))).toHaveLength(cardWrites);
  });
});

describe("scope", () => {
  it("ignores stripe-cus cards, unlinked client cards, other books and read-only books", async () => {
    await baselined();
    putCard("stripe-cus_ABC123", withBase(["EMAIL", "EMAIL:s@zephyrine.example"]));
    putCard(`dfwsc-client-${ONB_FORM_ID}-99`, BASE); // no submission, no link
    fake.addBook("other");
    fake.addCardTo("other", `${UID_A}.vcf`, vcard(UID_A, withBase(["TEL", "TEL:+1 999 555 0000"])));
    expect(await cycle()).toMatchObject({ status: "ok", baselined: 0, pushed: 0 });
    expect(update).not.toHaveBeenCalled();
    const rows = await db.select().from(contactStripeSyncCards);
    expect(rows.map((r) => r.contactUid)).toEqual([UID_A]);

    // A link whose submission matched somebody else's card (not ours) is not synced.
    await db.insert(clientOnboardingSubmissions).values({
      formId: ONB_FORM_ID,
      submissionId: 7,
      contactStatus: "updated",
      contactUid: "someone-elses-uid",
      projectCode: "CP-007",
      billingStatus: "linked",
      billingCustomerId: "cus_seven",
    });
    expect(await cycle()).toMatchObject({ status: "ok", baselined: 0 });
  });

  it("skips the whole cycle, with one log, when the onboarding book is read-only", async () => {
    await link(5, "CP-003", "cus_dash");
    const readOnlyBook = "ro-book";
    fake.addBook(readOnlyBook, true);
    const env = onboardingEnv({
      CONTACT_STRIPE_SYNC: "true",
      CLIENT_ONBOARDING_ADDRESSBOOK_PATH: readOnlyBook,
    });
    fake.addCardTo(readOnlyBook, `${UID_A}.vcf`, vcard(UID_A, BASE));
    expect(await cycle(env)).toMatchObject({ status: "read_only" });
    expect(await cycle(env)).toMatchObject({ status: "read_only" });
    expect(lines.filter((l) => l.text.includes("read-only"))).toHaveLength(1);
    expect(syncReports()).toHaveLength(0);
  });
});

describe("cards sharing one Customer", () => {
  it.each([
    ["listed oldest first", "20261101T110000Z", "20261101T120000Z"],
    ["listed newest first", "20261101T120000Z", "20261101T110000Z"],
  ])("applies the changes in REV order, last change wins (%s)", async (_label, revA, revB) => {
    await link(5, "CP-003", "cus_shared");
    await link(6, "CP-004", "cus_shared");
    putCard(UID_A, BASE);
    putCard(UID_B, BASE);
    expect(await cycle()).toMatchObject({ baselined: 2 });
    putCard(UID_A, withBase(["EMAIL", "EMAIL;TYPE=WORK:from-a@zephyrine.example"]), revA);
    putCard(UID_B, withBase(["EMAIL", "EMAIL;TYPE=WORK:from-b@zephyrine.example"]), revB);
    expect(await cycle()).toMatchObject({ pushed: 2 });
    const emails = update.mock.calls.map((c: unknown[]) => (c[1] as { email: string }).email);
    expect(emails).toEqual(
      revA < revB
        ? ["from-a@zephyrine.example", "from-b@zephyrine.example"]
        : ["from-b@zephyrine.example", "from-a@zephyrine.example"]
    );
    expect(update.mock.calls.every((c: unknown[]) => c[0] === "cus_shared")).toBe(true);
    const note = lines.find((l) => l.text.includes("REV order"));
    expect(note?.text).toContain("cus_shared");
    expect(note?.text).not.toMatch(/zephyrine\.example/);
  });
});

describe("errors", () => {
  it.each([
    ["connection", new Stripe.errors.StripeConnectionError({ message: "down" } as never)],
    [
      "rate limit",
      new Stripe.errors.StripeRateLimitError({ message: "slow", statusCode: 429 } as never),
    ],
    ["5xx", new Stripe.errors.StripeAPIError({ message: "oops", statusCode: 500 } as never)],
    [
      "401",
      new Stripe.errors.StripeAuthenticationError({ message: "key", statusCode: 401 } as never),
    ],
    ["403", new Stripe.errors.StripePermissionError({ message: "no", statusCode: 403 } as never)],
  ])(
    "retries next cycle after a retryable error (%s) and keeps the token",
    async (_label, error) => {
      await baselined();
      const token = await tokenOf();
      update.mockRejectedValueOnce(error);
      putCard(UID_A, withBase(["EMAIL", "EMAIL;TYPE=WORK:new@zephyrine.example"]));
      expect(await cycle()).toMatchObject({ status: "ok", pushed: 0, failed: 1 });
      expect(await tokenOf()).toBe(token);
      const failed = await stateOf(UID_A);
      expect(failed.lastError).toMatch(/^stripe\.customer_update:/);
      expect(failed.lastErrorHash).toBeNull();
      // Same delta again (after any auth back-off), the push now succeeds.
      vi.spyOn(Date, "now").mockReturnValue(Date.now() + 10 * 60_000);
      expect(await cycle()).toMatchObject({ pushed: 1, failed: 0 });
      expect(update).toHaveBeenCalledTimes(2);
      expect(update.mock.calls[1][1]).toEqual({ email: "new@zephyrine.example" });
      expect(update.mock.calls[1][2]).toEqual(update.mock.calls[0][2]); // same idempotency key
      expect((await stateOf(UID_A)).lastError).toBeNull();
      expect(await tokenOf()).not.toBe(token);
    }
  );

  it("stores a non-retryable error and retries only after the card changes again", async () => {
    await baselined();
    update.mockRejectedValueOnce(
      new Stripe.errors.StripeInvalidRequestError({ message: "bad", statusCode: 400 } as never)
    );
    putCard(UID_A, withBase(["EMAIL", "EMAIL;TYPE=WORK:new@zephyrine.example"]));
    expect(await cycle()).toMatchObject({ pushed: 0, failed: 1 });
    const failed = await stateOf(UID_A);
    expect(failed).toMatchObject({ lastError: "stripe.customer_update:400" });
    expect(failed.lastErrorHash).not.toBeNull();
    // The token moved on: the failed card is not looked at again.
    expect(await cycle()).toMatchObject({ failed: 0, pushed: 0 });
    // A full scan sees the same content (same ETag): still no retry.
    fake.expireSyncTokens();
    expect(await cycle()).toMatchObject({ fullScan: true, failed: 0, pushed: 0 });
    expect(update).toHaveBeenCalledTimes(1);
    // An edit that changes the content retries.
    putCard(UID_A, withBase(["EMAIL", "EMAIL;TYPE=WORK:fixed@zephyrine.example"]));
    expect(await cycle()).toMatchObject({ pushed: 1 });
    expect(update).toHaveBeenCalledTimes(2);
    expect((await stateOf(UID_A)).lastError).toBeNull();
  });

  it("holds the later cards of a Customer when an earlier one failed retryably", async () => {
    await link(5, "CP-003", "cus_shared");
    await link(6, "CP-004", "cus_shared");
    putCard(UID_A, BASE);
    putCard(UID_B, BASE);
    await cycle();
    putCard(UID_A, withBase(["TEL", "TEL:+1 111 555 0000"]), "20261101T110000Z");
    putCard(UID_B, withBase(["TEL", "TEL:+1 222 555 0000"]), "20261101T120000Z");
    update.mockRejectedValueOnce(
      new Stripe.errors.StripeConnectionError({ message: "x" } as never)
    );
    expect(await cycle()).toMatchObject({ pushed: 0, failed: 1 });
    expect(update).toHaveBeenCalledTimes(1);
    expect(await cycle()).toMatchObject({ pushed: 2 });
    expect(
      update.mock.calls.slice(1).map((c: unknown[]) => (c[1] as { phone: string }).phone)
    ).toEqual(["+1 111 555 0000", "+1 222 555 0000"]);
  });

  it("reports Nextcloud being down without failing or losing state", async () => {
    await baselined();
    fake.fail({ match: () => true, status: 503, times: 10 });
    expect(await cycle()).toMatchObject({ status: "nextcloud_unavailable" });
    expect(update).not.toHaveBeenCalled();
  });

  it("logs no names, emails, phone numbers, addresses or paths", async () => {
    await baselined();
    putCard(
      UID_A,
      withBase(
        ["EMAIL", "EMAIL;TYPE=WORK:new@zephyrine.example"],
        ["ADR", "ADR:;;1 Nowhere Rd;Plano;TX;75074;Narnia"]
      )
    );
    update.mockRejectedValueOnce(
      new Stripe.errors.StripeAPIError({
        message: "oops new@zephyrine.example",
        statusCode: 500,
      } as never)
    );
    await cycle();
    await cycle();
    const all = lines.map((l) => l.text).join("\n");
    expect(all).not.toMatch(
      /zephyrine|ophelia|quartermaine|555|Main St|Nowhere|Plano|Narnia|remote\.php|\.vcf/i
    );
    expect(all).toContain("country_unmappable");
  });
});

describe("label rules (mapCardToStripe)", () => {
  const map = (body: string[]) => mapCardToStripe(vcard("u", body));

  it("email: the entry labelled Account email wins, whatever the case or label format", () => {
    const grouped = map([
      "EMAIL;TYPE=WORK:contact@x.example",
      "item1.EMAIL:ap@x.example",
      "item1.X-ABLabel:account EMAIL",
    ]);
    expect(grouped.fields.email).toBe("ap@x.example");
    const typed = map(["EMAIL:contact@x.example", 'EMAIL;TYPE="Account email":ap@x.example']);
    expect(typed.fields.email).toBe("ap@x.example");
    const apple = map([
      "EMAIL:contact@x.example",
      "item2.EMAIL:ap@x.example",
      "item2.X-ABLabel:_$!<Account email>!$_",
    ]);
    expect(apple.fields.email).toBe("ap@x.example");
  });

  it("reads the exact format Nextcloud Contacts stores for custom labels (live fixture)", () => {
    const live = map([
      "EMAIL;TYPE=WORK:contact@x.example",
      "NEXTCLOUD2.EMAIL;TYPE=HOME:zz-label-test@example.com",
      "NEXTCLOUD2.X-ABLABEL:Account email",
      "TEL;TYPE=WORK:+1 555 0000",
      "NEXTCLOUD1.TEL;TYPE=HOME,VOICE:+1 555 0100",
      "NEXTCLOUD1.X-ABLABEL:Account phone",
      "ADR;TYPE=WORK:;;9 Other St;Plano;TX;75074;US",
      "NEXTCLOUD3.ADR;TYPE=HOME:;;1 Test St;Dallas;TX;75201;United States",
      "NEXTCLOUD3.X-ABLABEL:Billing address",
    ]);
    expect(live.fields.email).toBe("zz-label-test@example.com");
    expect(live.fields.phone).toBe("+1 555 0100");
    expect(live.fields.address).toEqual({
      line1: "1 Test St",
      city: "Dallas",
      state: "TX",
      postal_code: "75201",
      country: "US",
    });
    // Lower-case group and property names work the same.
    const lower = map([
      "EMAIL:a@x.example",
      "nextcloud1.email:b@x.example",
      "nextcloud1.x-ablabel:account EMAIL",
    ]);
    expect(lower.fields.email).toBe("b@x.example");
  });

  it("email: the only entry is used, several unlabelled ones leave it unchanged", () => {
    expect(map(["EMAIL:only@x.example"]).fields.email).toBe("only@x.example");
    const two = map(["EMAIL:a@x.example", "EMAIL:b@x.example"]);
    expect(two.fields.email).toBeUndefined();
    expect(two.notes).toContain("email_ambiguous");
    expect(
      map(["EMAIL:a@x.example", "EMAIL;TYPE=HOME:A@x.example"]).fields.email?.toLowerCase()
    ).toBe("a@x.example");
    expect(map(["EMAIL:not an email"]).notes).toContain("email_invalid");
    expect(map(["EMAIL:"]).fields.email).toBeUndefined();
  });

  it("phone: Account phone label, else the only TEL, else unchanged", () => {
    expect(map(["TEL:111", "item1.TEL:222", "item1.X-ABLabel:Account phone"]).fields.phone).toBe(
      "222"
    );
    expect(map(["TEL;TYPE=CELL:333"]).fields.phone).toBe("333");
    const two = map(["TEL:111", "TEL:222"]);
    expect(two.fields.phone).toBeUndefined();
    expect(two.notes).toContain("phone_ambiguous");
  });

  it("address: Billing address label, else the only ADR, else unchanged; maps the components", () => {
    const labelled = map([
      "ADR:;;1 Home St;Home;TX;75001;US",
      "item1.ADR:;Ste 2;9 Bill Rd;Billville;CA;90210;United States",
      "item1.X-ABLabel:Billing address",
    ]);
    expect(labelled.fields.address).toEqual({
      line1: "9 Bill Rd",
      line2: "Ste 2",
      city: "Billville",
      state: "CA",
      postal_code: "90210",
      country: "US",
    });
    expect(map(["ADR:;;1 Only St;Town;;;"]).fields.address).toEqual({
      line1: "1 Only St",
      city: "Town",
    });
    const two = map(["ADR:;;1 A St;;;;", "ADR:;;2 B St;;;;"]);
    expect(two.fields.address).toBeUndefined();
    expect(two.notes).toContain("address_ambiguous");
    expect(map(["ADR:;;;;;;"]).fields.address).toBeUndefined();
  });

  it("name: ORG, else FN, else nothing", () => {
    expect(map(["FN:A Person", "ORG:Acme\\, Inc.;Dept"]).fields.name).toBe("Acme, Inc.");
    expect(map(["FN:A Person"]).fields.name).toBe("A Person");
    expect(map(["EMAIL:a@x.example"]).fields.name).toBeUndefined();
  });

  it("reads REV in basic and extended formats", () => {
    expect(mapCardToStripe(vcard("u", [], "20261101T120000Z")).rev).toBe(Date.UTC(2026, 10, 1, 12));
    expect(mapCardToStripe(vcard("u", [], "2026-11-01T12:00:00Z")).rev).toBe(
      Date.UTC(2026, 10, 1, 12)
    );
    expect(mapCardToStripe("BEGIN:VCARD\r\nEND:VCARD\r\n").rev).toBeNull();
  });
});

describe("country mapping", () => {
  it.each([
    ["United States", "US"],
    ["USA", "US"],
    ["U.S.A.", "US"],
    ["us", "US"],
    ["United States of America", "US"],
    ["United Kingdom", "GB"],
    ["UK", "GB"],
    ["Canada", "CA"],
    ["Mexico", "MX"],
    ["Germany", "DE"],
    ["de", "DE"],
    ["  france ", "FR"],
  ])("%s -> %s", (input, expected) => {
    expect(countryCode(input)).toBe(expected);
  });

  it.each(["Narnia", "", "ZZ", "XX"])("leaves %j unmappable", (input) => {
    expect(countryCode(input)).toBeUndefined();
  });

  it("omits an unmappable country but keeps the rest of the address", () => {
    const mapped = mapCardToStripe(vcard("u", ["ADR:;;1 A St;Town;TX;75001;Narnia"]));
    expect(mapped.fields.address).toEqual({
      line1: "1 A St",
      city: "Town",
      state: "TX",
      postal_code: "75001",
    });
    expect(mapped.notes).toContain("country_unmappable");
  });
});

describe("onboarding contact step writes the Account email", () => {
  const ONBOARDING = onboardingEnv({ CONTACT_STRIPE_SYNC: "true" });
  const FULL = {
    company: "Zephyrine Widgets LLC",
    contact_name: "Ophelia Quartermaine",
    email: "Ophelia@Zephyrine.example",
    phone: "+1 214 555 0199",
    project_name: "Warehouse Portal",
    start_date: "2026-11-02",
    target_date: "2027-01-29",
    summary: "Build the warehouse portal MVP",
    lead_link: "https://cloud.test/apps/tables/#/table/8/row/301",
  };

  async function onboard(answers: Record<string, string>) {
    fake.addLead(301, "Zephyrine Widgets LLC");
    fake.questions.push({ ...BILLING_EMAIL_QUESTION });
    const run = () => runClientOnboardingCycle({ logger: logger(), env: ONBOARDING });
    expect((await run()).status).toBe("ok");
    fake.addSubmission(5, { ...FULL, ...answers });
    return run();
  }

  it("labels a valid billing email on the new card, in the format the sync reads", async () => {
    vi.spyOn(stripe.customers, "list").mockResolvedValue({ data: [] } as never);
    vi.spyOn(stripe.customers, "create").mockResolvedValue({ id: "cus_new" } as never);
    expect(await onboard({ billing_email: "AP@Zephyrine.example" })).toMatchObject({
      completed: 1,
    });
    const card =
      [...fake.cards.values()].find((c) => c.data.includes("UID:dfwsc-client-"))?.data ?? "";
    expect(card).toContain("NEXTCLOUD1.X-ABLABEL:Account email");
    expect(card).toContain("NEXTCLOUD1.EMAIL;TYPE=WORK:AP@Zephyrine.example");
    const mapped = mapCardToStripe(card);
    expect(mapped.fields.email).toBe("AP@Zephyrine.example");
    expect(card).toContain("EMAIL;TYPE=WORK:Ophelia@Zephyrine.example");
    expect(accounts).not.toHaveBeenCalled();
  });

  it("writes no label without a valid billing email", async () => {
    vi.spyOn(stripe.customers, "list").mockResolvedValue({ data: [] } as never);
    vi.spyOn(stripe.customers, "create").mockResolvedValue({ id: "cus_new" } as never);
    expect(await onboard({ billing_email: "not an email" })).toMatchObject({ completed: 1 });
    const card =
      [...fake.cards.values()].find((c) => c.data.includes("UID:dfwsc-client-"))?.data ?? "";
    expect(card).not.toMatch(/X-ABLABEL/i);
  });

  it("keeps one entry when the billing email is the contact email", async () => {
    expect(await onboard({ billing_email: "ophelia@zephyrine.example" })).toMatchObject({
      completed: 1,
    });
    const card =
      [...fake.cards.values()].find((c) => c.data.includes("UID:dfwsc-client-"))?.data ?? "";
    expect(card.match(/EMAIL/g)).toHaveLength(1);
    expect(mapCardToStripe(card).fields.email).toBe("ophelia@zephyrine.example");
  });

  it("adds the label to a matched card additively, and leaves an existing label alone", async () => {
    fake.addCard(
      "existing.vcf",
      vcard("someone-else", [
        "FN:Ophelia Quartermaine",
        "ORG:Other Co",
        "EMAIL;TYPE=WORK:ophelia@zephyrine.example",
      ])
    );
    expect(await onboard({ billing_email: "ap@zephyrine.example" })).toMatchObject({
      completed: 1,
    });
    const merged = fake.cards.get("existing.vcf")?.data ?? "";
    expect(merged).toContain("ORG:Other Co");
    expect(merged).toContain("ophelia@zephyrine.example");
    expect(mapCardToStripe(merged).fields.email).toBe("ap@zephyrine.example");

    // Already labelled by someone: not overwritten, not duplicated.
    const labelled = vcard("keeper", [
      "FN:Keeper",
      "ORG:Keep Co",
      "EMAIL:ophelia@zephyrine.example",
      "item1.EMAIL:mine@zephyrine.example",
      "item1.X-ABLabel:Account email",
    ]);
    fake.cards.clear();
    fake.addCard("keeper.vcf", labelled);
    await db.delete(clientOnboardingSubmissions);
    await db.delete(clientOnboardingSyncState);
    fake.submissions.clear();
    fake.addSubmission(8, { ...FULL, billing_email: "other@zephyrine.example" });
    await runClientOnboardingCycle({ logger: logger(), env: ONBOARDING });
    const kept = fake.cards.get("keeper.vcf")?.data ?? "";
    expect(kept.match(/X-ABLabel/gi)).toHaveLength(1);
    expect(mapCardToStripe(kept).fields.email).toBe("mine@zephyrine.example");
  });
});

describe("cycle claim across instances", () => {
  it("lets only one of two concurrent cycles run", async () => {
    await baselined();
    putCard(UID_A, withBase(["TEL", "TEL:+1 111 555 0000"]));
    fake.latencyMs = 40;
    const results = await Promise.all([cycle(), cycle()]);
    expect(results.map((r) => r.status).sort()).toEqual(["busy", "ok"]);
    expect(update).toHaveBeenCalledTimes(1);
    // The lock is released afterwards.
    fake.latencyMs = 0;
    expect(await cycle()).toMatchObject({ status: "ok" });
  });

  it("releases the claim when a cycle fails", async () => {
    await baselined();
    fake.fail({ match: () => true, status: 503, times: 1 });
    expect(await cycle()).toMatchObject({ status: "nextcloud_unavailable" });
    expect(await cycle()).toMatchObject({ status: "ok" });
  });

  it("a restarted runner over existing state neither re-baselines nor re-pushes", async () => {
    await baselined();
    putCard(UID_A, withBase(["TEL", "TEL:+1 111 555 0000"]));
    await cycle();
    expect(update).toHaveBeenCalledTimes(1);
    const before = await stateOf(UID_A);
    resetContactStripeSyncStateForTests(); // a fresh process: no in-memory state
    const runner = startContactStripeSync(logger(), on);
    await runner?.stop();
    expect(await cycle()).toMatchObject({ status: "ok", baselined: 0, pushed: 0 });
    expect(update).toHaveBeenCalledTimes(1);
    expect((await stateOf(UID_A)).baselineAt).toEqual(before.baselineAt);
  });

  it("replays the same idempotency key when the state write fails after a successful push", async () => {
    await baselined();
    putCard(UID_A, withBase(["TEL", "TEL:+1 111 555 0000"]));
    const realInsert = db.insert.bind(db);
    let armed = true;
    vi.spyOn(db, "insert").mockImplementation(((table: never) => {
      if (armed && update.mock.calls.length > 0) {
        armed = false;
        throw new Error("state write failed");
      }
      return realInsert(table);
    }) as never);
    expect(await cycle()).toMatchObject({ status: "error" });
    expect(update).toHaveBeenCalledTimes(1);
    expect(await tokenOf()).not.toBeNull();
    expect(await cycle()).toMatchObject({ status: "ok", pushed: 1 });
    expect(update).toHaveBeenCalledTimes(2);
    expect(update.mock.calls[1][1]).toEqual(update.mock.calls[0][1]);
    expect(update.mock.calls[1][2]).toEqual(update.mock.calls[0][2]);
  });
});

describe("the automation's own card writes", () => {
  it("does not push when the onboarding step appends to an already-baselined, linked card", async () => {
    await link(5, "CP-009", "cus_dash");
    putCard(UID_A, BASE);
    expect(await cycle()).toMatchObject({ baselined: 1 });
    const before = (await stateOf(UID_A)).lastHash;

    vi.spyOn(stripe.customers, "list").mockResolvedValue({ data: [] } as never);
    vi.spyOn(stripe.customers, "create").mockResolvedValue({ id: "cus_second" } as never);
    fake.addLead(301, "Zephyrine Widgets LLC");
    fake.questions.push({ ...BILLING_EMAIL_QUESTION });
    const env = onboardingEnv({ CONTACT_STRIPE_SYNC: "true" });
    const run = () => runClientOnboardingCycle({ logger: logger(), env });
    expect((await run()).status).toBe("ok");
    fake.addSubmission(8, {
      company: "Zephyrine Widgets LLC",
      contact_name: "Ophelia Quartermaine",
      email: "ap@zephyrine.example", // matches the existing card
      project_name: "Second Project",
      summary: "More work",
      billing_email: "second-project@zephyrine.example",
    });
    expect(await run()).toMatchObject({ completed: 1 });
    const edited = fake.cards.get(`${UID_A}.vcf`)?.data ?? "";
    expect(edited).toMatch(/X-ABLABEL:Account email/);

    // The append is ours: a baseline, not an edit.
    expect(await cycle()).toMatchObject({ status: "ok", baselined: 1, pushed: 0 });
    expect(update).not.toHaveBeenCalled();
    expect((await stateOf(UID_A)).lastHash).not.toBe(before);
    // A person's later edit pushes again.
    putCard(
      UID_A,
      [...BASE, "NOTE:x"].map((l) => (l.startsWith("TEL") ? "TEL:+1 111 555 0000" : l))
    );
    expect(await cycle()).toMatchObject({ pushed: 1 });
  });
});

describe("an onboarding write racing a sync cycle", () => {
  it("cycle reads, onboarding rewrites and resets, cycle writes: the next cycle baselines the new card without pushing", async () => {
    await baselined();
    // Make the next cycle re-baseline the card (the Customer changed), from what it reads now (v1).
    await db
      .update(billingCustomers)
      .set({ stripeCustomerId: "cus_relinked" })
      .where(eq(billingCustomers.clientCode, "CP-003"));
    const v2 = withBase(["TEL", "TEL:+1 111 555 0000"]);
    let raced = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (...args: Parameters<typeof fetch>) => {
        const res = await fake.fetch(...args);
        const init = args[1] as RequestInit | undefined;
        if (!raced && init?.method === "REPORT" && String(init.body).includes("sync-collection")) {
          raced = true;
          // The cycle has its v1 response; now the onboarding step rewrites the card and resets it.
          putCard(UID_A, v2);
          await resetCardBaseline(UID_A);
        }
        return res;
      })
    );
    expect(await cycle()).toMatchObject({ status: "ok", baselined: 1, pushed: 0 });
    expect(raced).toBe(true);
    // The stale v1 baseline was not written over the reset row.
    expect((await stateOf(UID_A)).baselineAt).toBeNull();

    expect(await cycle()).toMatchObject({ status: "ok", baselined: 1, pushed: 0 });
    expect(update).not.toHaveBeenCalled();
    const after = await stateOf(UID_A);
    expect(after.baselineAt).toBeInstanceOf(Date);
    expect(after.lastHash).toBe(
      combinedHash(fieldHashes(mapCardToStripe(vcard(UID_A, v2)).fields))
    );
    expect(await cycle()).toMatchObject({ pushed: 0 });
    expect(update).not.toHaveBeenCalled();
  });
});

describe("a reset against the cycle start, below the millisecond", () => {
  // The cycle's start is held at the database's microsecond precision. A reset a few
  // microseconds either side of it must be ordered correctly even inside one millisecond.
  const START = "2026-01-01 00:00:00.000900+00";

  /** Runs one cycle whose `SELECT now()` yields START, through the real driver. */
  async function cycleStartingAt() {
    const realConnect = pool.connect.bind(pool) as unknown as () => Promise<PoolClient>;
    vi.spyOn(pool, "connect").mockImplementationOnce((async () => {
      const client = await realConnect();
      const original = client.query;
      const query = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
      client.query = ((text: unknown, ...rest: unknown[]) =>
        typeof text === "string" && text.startsWith("SELECT now()")
          ? query(text.replace("now()", `'${START}'::timestamptz`), ...rest)
          : query(text, ...rest)) as never;
      // The pool reuses this connection: give it back unpatched so later cycles read the real clock.
      const release = client.release.bind(client) as (err?: boolean | Error) => void;
      client.release = ((err?: boolean | Error) => {
        client.query = original;
        release(err);
      }) as never;
      return client;
    }) as never);
    return cycle();
  }

  /** A card that is waiting for a baseline, reset at the given time (the shape of resetCardBaseline). */
  async function resetAt(resetAtText: string) {
    await link(5, "CP-003", "cus_dash");
    putCard(UID_A, BASE);
    expect(await cycle()).toMatchObject({ status: "ok", baselined: 1, pushed: 0 });
    await pool.query(
      `update contact_stripe_sync_cards
         set baseline_at = null, etag = null, last_hash = null, field_hashes = null,
             baseline_reset_at = $1::timestamptz
       where contact_uid = $2`,
      [resetAtText, UID_A]
    );
  }

  /** A baselined card with an edit waiting, whose reset time is set to the given time. */
  async function editedWithResetAt(resetAtText: string) {
    await baselined();
    putCard(UID_A, withBase(["EMAIL", "EMAIL;TYPE=WORK:new@zephyrine.example"]));
    await pool.query(
      "update contact_stripe_sync_cards set baseline_reset_at = $1::timestamptz where contact_uid = $2",
      [resetAtText, UID_A]
    );
  }

  it("writes the baseline when the reset finished before the cycle started, in the same millisecond", async () => {
    await resetAt("2026-01-01 00:00:00.000500+00");
    expect(await cycleStartingAt()).toMatchObject({ status: "ok", pushed: 0 });
    expect((await stateOf(UID_A)).baselineAt).toBeInstanceOf(Date);
    expect(update).not.toHaveBeenCalled();
  });

  // Regression guard: this case already held with a millisecond cycle start.
  // It fails if the reset side is ever truncated to milliseconds instead,
  // which would let a reset that landed mid-cycle through.
  it("does not write the baseline when the reset landed after the cycle started, in the same millisecond", async () => {
    await resetAt("2026-01-01 00:00:00.000950+00");
    expect(await cycleStartingAt()).toMatchObject({ status: "ok", pushed: 0 });
    expect((await stateOf(UID_A)).baselineAt).toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it("does not push when the reset landed after the cycle started, in the same millisecond", async () => {
    await editedWithResetAt("2026-01-01 00:00:00.000950+00");
    expect(await cycleStartingAt()).toMatchObject({ status: "ok", pushed: 0 });
    expect(update).not.toHaveBeenCalled();
    expect(lines.some((l) => l.text.includes("reset by onboarding"))).toBe(true);
  });

  it("does not block a reset at exactly the cycle start: the baseline is written", async () => {
    await resetAt(START);
    expect(await cycleStartingAt()).toMatchObject({ status: "ok", pushed: 0 });
    expect((await stateOf(UID_A)).baselineAt).toBeInstanceOf(Date);
  });

  it("does not block a push for a reset at exactly the cycle start", async () => {
    await editedWithResetAt(START);
    expect(await cycleStartingAt()).toMatchObject({ status: "ok", pushed: 1 });
    expect(update).toHaveBeenCalledTimes(1);
  });
});

describe("onboarding rewrite windows", () => {
  it("does not push a card whose reset and rewrite landed after the cycle started", async () => {
    await baselined();
    // A cycle starts, then onboarding resets and rewrites the card, then the cycle reads v2.
    const v2 = withBase(["TEL", "TEL:+1 111 555 0000"]);
    let raced = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (...args: Parameters<typeof fetch>) => {
        const init = args[1] as RequestInit | undefined;
        if (!raced && init?.method === "REPORT" && String(init.body).includes("sync-collection")) {
          raced = true;
          await resetCardBaseline(UID_A);
          putCard(UID_A, v2);
        }
        return fake.fetch(...args);
      })
    );
    expect(await cycle()).toMatchObject({ status: "ok", pushed: 0 });
    expect(raced).toBe(true);
    expect(update).not.toHaveBeenCalled();
    expect(lines.some((l) => l.text.includes("reset by onboarding"))).toBe(true);

    expect(await cycle()).toMatchObject({ status: "ok", baselined: 1, pushed: 0 });
    expect(update).not.toHaveBeenCalled();
    expect((await stateOf(UID_A)).lastHash).toBe(
      combinedHash(fieldHashes(mapCardToStripe(vcard(UID_A, v2)).fields))
    );
  });

  it("re-baselines, without pushing, a card whose onboarding write failed after the reset", async () => {
    await link(5, "CP-009", "cus_dash");
    putCard(UID_A, BASE);
    expect(await cycle()).toMatchObject({ baselined: 1 });
    vi.spyOn(stripe.customers, "list").mockResolvedValue({ data: [] } as never);
    fake.addLead(301, "Zephyrine Widgets LLC");
    fake.questions.push({ ...BILLING_EMAIL_QUESTION });
    const env = onboardingEnv({ CONTACT_STRIPE_SYNC: "true" });
    const run = () => runClientOnboardingCycle({ logger: logger(), env });
    expect((await run()).status).toBe("ok");
    fake.fail({
      match: (r) => r.method === "PUT" && r.path.includes(UID_A),
      status: 500,
      times: 1,
    });
    fake.addSubmission(8, {
      company: "Zephyrine Widgets LLC",
      contact_name: "Ophelia Quartermaine",
      email: "ap@zephyrine.example",
      project_name: "Second Project",
      summary: "More work",
      billing_email: "second-project@zephyrine.example",
    });
    await run();
    expect(fake.cards.get(`${UID_A}.vcf`)?.data).not.toMatch(/X-ABLABEL/i); // write failed
    expect((await stateOf(UID_A)).baselineAt).toBeNull(); // but the card was reset
    // A person edits the card afterwards: the reset card is baselined from what is there, once.
    expect(await cycle()).toMatchObject({ status: "ok", fullScan: true, baselined: 1, pushed: 0 });
    expect(update).not.toHaveBeenCalled();
    putCard(UID_A, withBase(["TEL", "TEL:+1 111 555 0000"]));
    expect(await cycle()).toMatchObject({ pushed: 1 });
  });
});

describe("cycle lock release failure", () => {
  it("destroys a connection whose unlock fails, so the next cycle can take the lock", async () => {
    await baselined();
    const realConnect = pool.connect.bind(pool) as unknown as () => Promise<PoolClient>;
    const releases: unknown[] = [];
    vi.spyOn(pool, "connect").mockImplementationOnce((async () => {
      const client = await realConnect();
      const query = client.query.bind(client) as (...a: unknown[]) => Promise<unknown>;
      client.query = ((text: unknown, ...rest: unknown[]) =>
        typeof text === "string" && text.includes("pg_advisory_unlock")
          ? Promise.reject(new Error("connection reset"))
          : query(text, ...rest)) as never;
      const release = client.release.bind(client) as (err?: boolean | Error) => void;
      client.release = ((err?: boolean | Error) => {
        releases.push(err);
        release(err);
      }) as never;
      return client;
    }) as never);
    expect(await cycle()).toMatchObject({ status: "ok" });
    expect(releases).toEqual([true]);
    expect(lines.some((l) => l.level === "error" && l.text.includes("cycle lock"))).toBe(true);
    // The destroyed session frees its lock; the next cycle gets it.
    let next = await cycle();
    for (let i = 0; i < 40 && next.status === "busy"; i++) {
      await new Promise((r) => setTimeout(r, 50));
      next = await cycle();
    }
    expect(next.status).toBe("ok");
  });
});

describe("partial addresses", () => {
  it("sends only the non-blank address parts, never empty strings or an unmappable country", async () => {
    await baselined();
    putCard(UID_A, withBase(["ADR", "ADR:;;5 New St;;;75001;Narnia"]));
    await cycle();
    expect(update.mock.calls[0][1]).toEqual({
      address: { line1: "5 New St", postal_code: "75001" },
    });
  });
});

describe("persistent Stripe auth failures", () => {
  it("backs off exponentially instead of hitting Stripe every interval, and resets on success", async () => {
    await baselined();
    const now = vi.spyOn(Date, "now");
    const t0 = Date.now();
    now.mockReturnValue(t0);
    putCard(UID_A, withBase(["TEL", "TEL:+1 111 555 0000"]));
    update.mockRejectedValue(
      new Stripe.errors.StripeAuthenticationError({ message: "k", statusCode: 401 } as never)
    );

    expect(await cycle()).toMatchObject({ failed: 1 });
    const reports = fake.requests.length;
    // Within the first back-off (one interval, 120s): the cycle does not even call Nextcloud.
    now.mockReturnValue(t0 + 60_000);
    expect(await cycle()).toMatchObject({ status: "backoff" });
    expect(fake.requests.length).toBe(reports);
    // After it: another failure doubles the wait.
    now.mockReturnValue(t0 + 121_000);
    expect(await cycle()).toMatchObject({ failed: 1 });
    now.mockReturnValue(t0 + 121_000 + 200_000);
    expect(await cycle()).toMatchObject({ status: "backoff" });
    // Capped at 30 minutes, and a success clears it.
    update.mockResolvedValue({ id: "cus_x" } as never);
    now.mockReturnValue(t0 + 121_000 + 241_000);
    expect(await cycle()).toMatchObject({ pushed: 1 });
    expect(await cycle()).toMatchObject({ status: "ok" });
  });
});

describe("the onboarding card write path and the running poller", () => {
  it("gets no contact cycle between the first baseline reset and the end of the card write", async () => {
    await link(5, "CP-009", "cus_dash");
    putCard(UID_A, BASE);
    expect(await cycle()).toMatchObject({ baselined: 1 });
    vi.spyOn(stripe.customers, "list").mockResolvedValue({ data: [] } as never);
    fake.addLead(301, "Zephyrine Widgets LLC");
    fake.questions.push({ ...BILLING_EMAIL_QUESTION });
    const env = onboardingEnv({ CONTACT_STRIPE_SYNC: "true" });
    await runClientOnboardingCycle({ logger: logger(), env });
    fake.addSubmission(9, {
      company: "Zephyrine Widgets LLC",
      email: "ap@zephyrine.example",
      project_name: "Warehouse Portal",
      summary: "Build it",
      billing_email: "accounts@zephyrine.example",
    } as never);

    let writing = false;
    let writes = 0;
    let reportsDuringWrite = 0;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (...args: Parameters<typeof fetch>) => {
        const init = args[1] as RequestInit | undefined;
        if (writing && init?.method === "REPORT") reportsDuringWrite++;
        if (init?.method !== "PUT" || !String(args[0]).endsWith(`${UID_A}.vcf`)) {
          return fake.fetch(...args);
        }
        // A slow card write: long enough that a contact cycle started by a baseline reset would run during it.
        writing = true;
        writes++;
        await new Promise((resolve) => setTimeout(resolve, 3000));
        writing = false;
        return fake.fetch(...args);
      })
    );
    // The default interval is 2 minutes, so no timer tick falls inside this test.
    const runner = startContactStripeSync(logger(), env);
    await vi.waitFor(() => expect(syncReports().length).toBeGreaterThan(1), { timeout: 5000 });
    try {
      await runClientOnboardingCycle({ logger: logger(), env });
    } finally {
      await runner?.stop();
    }
    expect(writes).toBe(1);
    expect(reportsDuringWrite).toBe(0);
  }, 20_000);
});
