/**
 * Verified billing events, applied to accounts (SCRUM-84).
 *
 * The rules themselves are tested to exhaustion in entitlement.test.ts.
 * These check the wiring: that an event reaches the right Owner, that a
 * replay or an out-of-order event does no harm, that a failure reason can
 * ask an Owner whether they are well and can do nothing more than that, and
 * that billing is stopped where the rules say it must be.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { authStore } from "@/lib/auth/store";
import { now, resetClockForTesting } from "@/lib/auth/clock";
import { resetVaultsForTesting, vaultFor } from "@/lib/state/mockDatabase";
import { listOutbox, resetOutbox } from "@/lib/email/outbox";
import { resetLedger, listLedger, alreadyApplied } from "@/lib/billing/ledger";
import { ensureBillingAccount, getBillingAccount, resetBillingAccounts } from "@/lib/billing/accounts";
import { applyBillingEvent, applyLiveEvent, syncLiveness, CONCERN_COOLDOWN_DAYS } from "@/lib/billing/apply";
import { runBillingFollowUps } from "@/lib/billing/followups";
import { handleWebhook } from "@/lib/billing";
import { effects } from "@/lib/billing/entitlement";
import { readFailure } from "@/lib/billing/triage";
import { createStubDriver } from "@/lib/billing/drivers/stub";
import type { BillingDriver, BillingEvent } from "@/lib/billing/types";
import { runCheckInJob } from "@/lib/jobs/daily";
import { quietConsole } from "./harness";

const DAY = 86_400_000;
let restore: () => void;

beforeEach(() => {
  restore = quietConsole();
  authStore.resetForTesting();
  resetVaultsForTesting();
  resetOutbox();
  resetLedger();
  resetBillingAccounts();
  resetClockForTesting();
});
afterEach(() => restore());

/** An Owner with an account, a vault and (optionally) a linked subscription. */
function owner(id = "meera", opts: { subscription?: string; plan?: "monthly" | "yearly" | "lifetime"; silentDays?: number } = {}) {
  authStore.users.set(id, { id, name: "Meera", email: `${id}@example.com` } as never);
  const vault = vaultFor(id);
  vault.checkIn();
  if (opts.silentDays) vault.simulatedElapsedDays = opts.silentDays;
  const account = ensureBillingAccount(id);
  if (opts.subscription) account.providerSubscriptionId = opts.subscription;
  if (opts.plan) account.plan = opts.plan;
  return { id, vault, account };
}

let n = 0;
function event(type: string, over: Partial<BillingEvent> = {}): BillingEvent {
  n += 1;
  return { id: `evt_${n}`, type, raw: {}, ...over };
}

describe("triage: reading why a payment failed", () => {
  test("says what it can from the gateway's own words", () => {
    const read = (s: string) => readFailure(s).kind;
    assert.equal(read("payment_failed | Card expired | BAD_REQUEST_ERROR"), "card_expired");
    assert.equal(read("Insufficient funds in the account"), "insufficient_funds");
    assert.equal(read("The mandate has been revoked by the customer's bank"), "mandate_revoked");
    assert.equal(read("emandate cancelled"), "mandate_revoked");
    assert.equal(read("Customer account is frozen"), "account_closed");
    assert.equal(read("Account closed"), "account_closed");
  });

  test("only a closed account or a revoked mandate is a strong sign; the rest raise nothing", () => {
    const concern = (s?: string) => readFailure(s).concern;
    assert.equal(concern("Account frozen"), "strong");
    assert.equal(concern("Mandate revoked"), "strong");
    assert.equal(concern("Card expired"), "weak");
    assert.equal(concern("Insufficient funds"), "weak");
    assert.equal(concern("Declined by the bank"), "none");
    assert.equal(concern("OTP expired"), "none", "an expired OTP is not an expired card");
    assert.equal(concern(""), "none");
    assert.equal(concern(undefined), "none", "no reason given reads as unknown, which holds");
  });
});

describe("applying an event to an account", () => {
  test("an event nobody here owns is unmatched, and creates nothing", () => {
    const r = applyBillingEvent(event("subscription.charged", { reference: "lc_nobody", providerSubscriptionId: "sub_x" }));
    assert.equal(r.outcome, "unmatched");
    assert.equal(getBillingAccount("meera"), undefined);
  });

  test("an event type we do not act on is ignored, matched or not", () => {
    owner("meera");
    assert.equal(applyBillingEvent(event("subscription.authenticated", { reference: getBillingAccount("meera")!.reference })).outcome, "ignored");
    assert.equal(applyBillingEvent(event("payment.refunded", { reference: "lc_nobody" })).outcome, "ignored");
  });

  test("matches by our reference, then remembers the provider's subscription id", () => {
    const { account } = owner("meera");
    const r = applyBillingEvent(event("subscription.charged", { reference: account.reference, providerSubscriptionId: "sub_1" }));
    assert.equal(r.outcome, "applied");
    assert.equal(account.providerSubscriptionId, "sub_1");
    // Later events may carry only the subscription id.
    const again = applyBillingEvent(event("subscription.pending", { providerSubscriptionId: "sub_1" }));
    assert.equal(again.outcome, "applied");
    assert.equal(account.state, "past_due");
  });

  test("a failed subscription payment makes an account past due, and a payment brings it back", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    applyBillingEvent(event("payment.failed", { providerSubscriptionId: "sub_1", failureReason: "Declined" }));
    assert.equal(account.state, "past_due");
    applyBillingEvent(event("subscription.charged", { providerSubscriptionId: "sub_1" }));
    assert.equal(account.state, "active");
  });

  test("a failed one-time order is not a failed subscription", () => {
    const { account } = owner("meera"); // never subscribed
    const r = applyBillingEvent(event("payment.failed", { reference: account.reference, failureReason: "Declined" }));
    assert.equal(r.outcome, "ignored");
    assert.equal(account.state, "active");
  });

  test("a failure older than a payment already seen is out of date and changes nothing", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    applyBillingEvent(event("subscription.charged", { providerSubscriptionId: "sub_1", occurredAt: 2_000 }));
    const late = applyBillingEvent(event("payment.failed", { providerSubscriptionId: "sub_1", occurredAt: 1_000 }));
    assert.equal(late.outcome, "ignored");
    assert.equal(account.state, "active");
    // A failure after the payment still counts.
    applyBillingEvent(event("payment.failed", { providerSubscriptionId: "sub_1", occurredAt: 3_000 }));
    assert.equal(account.state, "past_due");
  });

  test("retries giving up while the Owner still checks in is grace, and the provider is left alone", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    applyBillingEvent(event("subscription.halted", { providerSubscriptionId: "sub_1", failureReason: "Declined" }));
    assert.equal(account.state, "grace");
    assert.equal(account.cancelPending, false, "grace still allows billing attempts");
  });

  test("retries giving up on a silent Owner is preserved, and billing must stop", () => {
    const { account } = owner("meera", { subscription: "sub_1", silentDays: 300 });
    applyBillingEvent(event("subscription.halted", { providerSubscriptionId: "sub_1" }));
    assert.equal(account.state, "preserved");
    assert.equal(account.cancelPending, true);
  });

  test("when the heartbeat cannot be read, uncertainty holds: preserved, never grace", () => {
    const account = ensureBillingAccount("ghost"); // no vault at all
    account.providerSubscriptionId = "sub_g";
    applyBillingEvent(event("subscription.halted", { providerSubscriptionId: "sub_g" }));
    assert.equal(account.state, "preserved");
  });

  test("a lifetime purchase cannot fail or lapse, whatever arrives", () => {
    const { account } = owner("meera", { plan: "lifetime", subscription: "sub_1" });
    account.market = "india";
    applyBillingEvent(event("order.paid", { reference: account.reference, money: { amount: 295_000, currency: "INR" } }));
    assert.equal(account.lifetime, true);
    assert.equal(account.cancelPending, true, "the old subscription must stop: nothing more is ever owed");
    for (const type of ["payment.failed", "subscription.halted"]) {
      applyBillingEvent(event(type, { providerSubscriptionId: "sub_1", failureReason: "Account frozen" }));
    }
    assert.equal(account.state, "active");
  });

  test("lifetime is granted only for the lifetime price, not because it was once chosen", () => {
    const { account } = owner("meera", { plan: "lifetime", subscription: "sub_1" });
    account.market = "india";
    const pay = (over: Partial<BillingEvent>) => applyBillingEvent(event("payment.captured", { reference: account.reference, ...over }));
    pay({ money: { amount: 2_360, currency: "INR" } }); // a month's charge
    pay({ money: { amount: 295_000, currency: "USD" } }); // the wrong currency
    pay({ money: { amount: 295_000, currency: "INR" }, providerSubscriptionId: "sub_1" }); // a subscription
    pay({}); // no amount at all
    assert.equal(account.lifetime, false);
  });

  test("a payment older than a failure already seen does not bring the account back", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    applyBillingEvent(event("subscription.pending", { providerSubscriptionId: "sub_1", occurredAt: 2_000 }));
    applyBillingEvent(event("subscription.charged", { providerSubscriptionId: "sub_1", occurredAt: 1_000 }));
    assert.equal(account.state, "past_due");
  });

  test("a new subscription replaces the old one, whose late events then change nothing", () => {
    const { account } = owner("meera", { subscription: "sub_old" });
    applyBillingEvent(event("subscription.charged", { reference: account.reference, providerSubscriptionId: "sub_new" }));
    assert.equal(account.providerSubscriptionId, "sub_new");
    for (const type of ["subscription.halted", "subscription.cancelled"]) {
      const r = applyBillingEvent(event(type, { reference: account.reference, providerSubscriptionId: "sub_old" }));
      assert.equal(r.outcome, "ignored");
    }
    assert.equal(account.state, "active");
    assert.equal(account.subscriptionEndedAt, undefined);
  });

  test("a failure that does not name the subscription keeps its reason but moves no state", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    applyBillingEvent(event("payment.failed", { reference: account.reference, failureReason: "Account frozen" }));
    assert.equal(account.state, "active");
    assert.equal(account.lastFailure?.reading.kind, "account_closed");
    assert.equal(account.concernPending, true);
  });

  test("a subscription ending at the provider changes nothing the Owner may do", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    account.cancelPending = true;
    applyBillingEvent(event("subscription.cancelled", { providerSubscriptionId: "sub_1" }));
    assert.equal(account.state, "active");
    assert.equal(account.cancelPending, false, "nothing left to cancel");
  });
});

describe("a payment failure that may mean the Owner has died", () => {
  const fail = (id: string, reason: string, at = new Date()) =>
    applyBillingEvent(event("payment.failed", { providerSubscriptionId: "sub_1", failureReason: reason }), at);

  test("a frozen account or a revoked mandate asks the Owner once, and moves no state beyond past due", () => {
    const { account } = owner("meera", { subscription: "sub_1", silentDays: 300 });
    fail("meera", "Your bank account is frozen");
    assert.equal(account.concernPending, true);
    assert.equal(account.state, "past_due", "a reading never preserves, archives or releases");
    assert.equal(effects(account.state).release, "enabled");
  });

  test("an expired card, no funds or a plain decline ask nothing", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    for (const reason of ["Card expired", "Insufficient funds", "Declined by the bank"]) fail("meera", reason);
    assert.equal(account.concernPending, false);
  });

  test("the Owner is asked in one plain email, once, and a retried failure does not ask again", async () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    const driver = createStubDriver();
    const day0 = new Date("2026-12-01T10:00:00Z");
    fail("meera", "Mandate revoked", day0);
    const first = await runBillingFollowUps("meera", driver, day0);
    assert.equal(first.asked, 1);
    const mails = listOutbox().filter((e) => e.to === "meera@example.com" && e.status === "sent");
    assert.equal(mails.length, 1);
    assert.equal(mails[0].subject, "Please tell us you are well");
    assert.equal(account.concernPending, false);

    // The provider retries and fails again the next day: no second email.
    fail("meera", "Mandate revoked", new Date(day0.getTime() + DAY));
    assert.equal(account.concernPending, false);
    // After the cooldown a new one is allowed.
    fail("meera", "Mandate revoked", new Date(day0.getTime() + (CONCERN_COOLDOWN_DAYS + 1) * DAY));
    assert.equal(account.concernPending, true);
  });

  test("an email that fails to send is retried, not forgotten", async () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    account.concernPending = true;
    const before = process.env.EMAIL_DRIVER;
    process.env.EMAIL_DRIVER = "brevo"; // no API key, so the send fails
    try {
      const r = await runBillingFollowUps("meera", createStubDriver());
      assert.equal(r.failed, 1);
      assert.equal(account.concernPending, true, "kept for the next pass");
    } finally {
      if (before === undefined) delete process.env.EMAIL_DRIVER;
      else process.env.EMAIL_DRIVER = before;
    }
    assert.equal((await runBillingFollowUps("meera", createStubDriver())).asked, 1);
    assert.equal(account.concernPending, false);
  });

  test("nobody is asked once the notes have gone out, or the Owner said they are done", async () => {
    for (const state of ["released", "archived"] as const) {
      const { account } = owner(state, { subscription: `sub_${state}` });
      account.state = state;
      applyBillingEvent(event("payment.failed", { providerSubscriptionId: `sub_${state}`, failureReason: "Account frozen" }));
      assert.equal(account.concernPending, false);
      account.concernPending = true; // raised just before
      assert.equal((await runBillingFollowUps(state, createStubDriver())).asked, 0);
      assert.equal(account.concernPending, false);
    }
    assert.equal(listOutbox().length, 0);
  });
});

describe("stopping billing where the rules say it must stop", () => {
  const failing: BillingDriver = {
    ...createStubDriver(),
    async cancelSubscription() {
      return { ok: false, error: "Razorpay is down" };
    },
  };

  test("the provider is told to cancel at once, and the flag clears only when it confirms", async () => {
    const { account } = owner("meera", { subscription: "sub_1", silentDays: 300 });
    applyBillingEvent(event("subscription.halted", { providerSubscriptionId: "sub_1" }));
    assert.equal(account.cancelPending, true);

    const bad = await runBillingFollowUps("meera", failing);
    assert.equal(bad.failed, 1);
    assert.equal(account.cancelPending, true, "kept, so the next pass retries");

    const calls: Array<[string, boolean]> = [];
    const good: BillingDriver = {
      ...createStubDriver(),
      async cancelSubscription(id, atCycleEnd) {
        calls.push([id, atCycleEnd]);
        return { ok: true, data: { providerSubscriptionId: id, status: "cancelled" } };
      },
    };
    const ok = await runBillingFollowUps("meera", good);
    assert.equal(ok.cancelled, 1);
    assert.deepEqual(calls, [["sub_1", false]], "immediately, not at the end of the cycle");
    assert.equal(account.cancelPending, false);

    // The hourly job must not cancel the same subscription every hour.
    syncLiveness("meera");
    applyLiveEvent("meera", { type: "asserted_finished", by: "witness" }, "test");
    assert.equal(account.state, "archived");
    assert.equal(account.cancelPending, false);
  });

  test("a driver that is not configured leaves it pending and says why", async () => {
    const { account } = owner("meera", { subscription: "sub_1", silentDays: 300 });
    applyBillingEvent(event("subscription.halted", { providerSubscriptionId: "sub_1" }));
    const off: BillingDriver = { ...createStubDriver(), ready: false, notReadyReason: "RAZORPAY_KEY_ID is not set" };
    const r = await runBillingFollowUps("meera", off);
    assert.equal(r.failed, 1);
    assert.match(r.errors[0], /RAZORPAY_KEY_ID/);
    assert.equal(account.cancelPending, true);
  });

  test("paying again before it was cancelled keeps the subscription", () => {
    const { account } = owner("meera", { subscription: "sub_1", silentDays: 300 });
    applyBillingEvent(event("subscription.halted", { providerSubscriptionId: "sub_1" }));
    assert.equal(account.cancelPending, true);
    applyBillingEvent(event("subscription.charged", { providerSubscriptionId: "sub_1" }));
    assert.equal(account.state, "active");
    assert.equal(account.cancelPending, false);
  });

  test("an archived or released account is never billed", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    account.state = "grace";
    applyLiveEvent("meera", { type: "asserted_finished", by: "owner" }, "test");
    assert.equal(account.state, "archived");
    assert.equal(account.cancelPending, true);
  });
});

describe("liveness and release", () => {
  test("one pass of the check-in job preserves a silent Owner and stops their billing, then has nothing left to do", async () => {
    const { account } = owner("meera", { subscription: "sub_1", silentDays: 300 });
    owner("arjun", { subscription: "sub_2" }); // paying and well: left alone
    account.state = "grace";
    const first = await runCheckInJob();
    assert.deepEqual(first.errors, []);
    assert.equal(account.state, "preserved");
    assert.equal(account.cancelPending, false);
    assert.ok(account.subscriptionEndedAt);
    const history = account.history.length;
    await runCheckInJob();
    assert.equal(account.history.length, history, "not cancelled again an hour later");
    assert.equal(getBillingAccount("arjun")?.state, "active");
    assert.equal(getBillingAccount("arjun")?.subscriptionEndedAt, undefined);
  });

  test("the check-in job keeps an account's state in step with the heartbeat", () => {
    const { id, vault, account } = owner("meera", { subscription: "sub_1" });
    account.state = "grace";
    vault.simulatedElapsedDays = 300; // the ladder has started
    syncLiveness(id);
    assert.equal(account.state, "preserved", "someone who stopped paying in March can still die in June");
    vault.checkIn();
    syncLiveness(id);
    assert.equal(account.state, "grace", "the Owner's word wins, and they are still not paying");
  });

  test("an Owner with no billing account is left alone", () => {
    authStore.users.set("solo", { id: "solo", name: "S", email: "s@example.com" } as never);
    vaultFor("solo").simulatedElapsedDays = 300;
    assert.equal(syncLiveness("solo"), undefined);
    assert.equal(getBillingAccount("solo"), undefined);
  });

  test("a vacation is not silence", () => {
    const { id, vault, account } = owner("meera", { silentDays: 300 });
    account.state = "preserved";
    vault.startVacation(new Date(now().getTime() + 30 * DAY));
    assert.equal(vault.isOnVacation(), true);
    syncLiveness(id);
    assert.equal(account.state, "grace", "the ladder is off by the Owner's choice, so this is not escalation");
  });

  test("a completed release is recorded even for an Owner who never touched billing", () => {
    authStore.users.set("solo", { id: "solo", name: "S", email: "s@example.com" } as never);
    const r = applyLiveEvent("solo", { type: "release_completed", witnessConfirmed: true, beneficiaryConfirmed: true, ownerWarned: true }, "release");
    assert.equal(r?.state, "released");
    assert.equal(getBillingAccount("solo")?.state, "released");
  });

  test("a release that lacks a side, or the Owner's warning, is refused", () => {
    const { account } = owner("meera");
    for (const bad of [
      { witnessConfirmed: false, beneficiaryConfirmed: true, ownerWarned: true },
      { witnessConfirmed: true, beneficiaryConfirmed: false, ownerWarned: true },
      { witnessConfirmed: true, beneficiaryConfirmed: true, ownerWarned: false },
    ]) {
      applyLiveEvent("meera", { type: "release_completed", ...bad }, "release");
      assert.equal(account.state, "active");
    }
  });

  test("once the notes are out nobody is charged, even if the rules refused to call it a release", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    applyLiveEvent("meera", { type: "release_completed", witnessConfirmed: true, beneficiaryConfirmed: true, ownerWarned: false }, "release");
    assert.equal(account.cancelPending, true);
    syncLiveness("meera");
    assert.equal(account.cancelPending, true, "the job does not undo it");
  });

  test("a release stops billing the account", () => {
    const { account } = owner("meera", { subscription: "sub_1" });
    applyLiveEvent("meera", { type: "release_completed", witnessConfirmed: true, beneficiaryConfirmed: true, ownerWarned: true }, "release");
    assert.equal(account.state, "released");
    assert.equal(account.cancelPending, true);
  });
});

describe("the webhook, end to end with the Razorpay driver", () => {
  const SECRET = "whsec_unit_test";
  const env = { ...process.env };
  let fetched: Array<{ url: string; body?: string }>;
  const realFetch = globalThis.fetch;

  beforeEach(() => {
    process.env.BILLING_DRIVER = "razorpay";
    process.env.RAZORPAY_KEY_ID = "rzp_test_unit";
    process.env.RAZORPAY_KEY_SECRET = "unit-secret";
    process.env.RAZORPAY_WEBHOOK_SECRET = SECRET;
    fetched = [];
    globalThis.fetch = (async (url: string | URL | Request, init?: RequestInit) => {
      fetched.push({ url: String(url), body: init?.body as string | undefined });
      return new Response(JSON.stringify({ id: "sub_1", status: "cancelled" }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
  });
  afterEach(() => {
    globalThis.fetch = realFetch;
    for (const k of ["BILLING_DRIVER", "RAZORPAY_KEY_ID", "RAZORPAY_KEY_SECRET", "RAZORPAY_WEBHOOK_SECRET"]) {
      if (env[k] === undefined) delete process.env[k];
      else process.env[k] = env[k];
    }
  });

  function post(body: object, eventId: string) {
    const raw = JSON.stringify(body);
    const headers = new Headers({
      "x-razorpay-signature": createHmac("sha256", SECRET).update(raw, "utf8").digest("hex"),
      "x-razorpay-event-id": eventId,
    });
    return handleWebhook(raw, headers);
  }
  const halted = (reference: string, reason: string, createdAt = 1_000) => ({
    event: "subscription.halted",
    created_at: createdAt,
    payload: {
      subscription: { entity: { id: "sub_1", notes: { legacrypt_reference: reference } } },
      payment: { entity: { id: "pay_1", error_reason: "payment_failed", error_description: reason } },
    },
  });
  const charged = (reference: string, createdAt: number) => ({
    event: "subscription.charged",
    created_at: createdAt,
    payload: {
      subscription: { entity: { id: "sub_1", notes: { legacrypt_reference: reference } } },
      payment: { entity: { id: "pay_2", amount: 23_600, currency: "INR" } },
    },
  });

  test("a verified failure reaches the right Owner, preserves a silent one, and cancels billing afterwards", async () => {
    const { account } = owner("meera", { silentDays: 300 });
    const out = post(halted(account.reference, "Your bank account is frozen"), "evt_h1");
    assert.ok(out.ok && !out.replayed && out.matched);
    assert.equal(account.state, "preserved");
    assert.equal(account.providerSubscriptionId, "sub_1");
    assert.equal(account.lastFailure?.reading.kind, "account_closed", "the gateway's own words were read");
    assert.equal(account.concernPending || account.concernRaisedAt !== undefined, true);

    // after() has no request here, so the follow-ups ran straight away.
    await new Promise((r) => setTimeout(r, 25));
    assert.ok(fetched.some((f) => f.url.endsWith("/subscriptions/sub_1/cancel")), JSON.stringify(fetched));
    assert.equal(account.cancelPending, false);
    assert.equal(
      listOutbox().filter((e) => e.to === "meera@example.com" && e.status === "sent").length,
      1,
      "and the Owner was asked once"
    );
  });

  test("a replay is acknowledged and applies nothing a second time", () => {
    const { account } = owner("meera", { silentDays: 300 });
    const first = post(halted(account.reference, "Declined"), "evt_h2");
    assert.ok(first.ok && !first.replayed);
    const history = account.history.length;
    const again = post(halted(account.reference, "Declined"), "evt_h2");
    assert.ok(again.ok && again.replayed);
    assert.equal(account.history.length, history);
    assert.equal(listLedger().filter((e) => e.outcome === "applied").length, 1);
  });

  test("a late failure delivered after a later payment cannot undo it", () => {
    const { account } = owner("meera");
    post(charged(account.reference, 5_000), "evt_c1");
    post(halted(account.reference, "Declined", 4_000), "evt_late");
    assert.equal(account.state, "active");
    assert.equal(listLedger().find((e) => e.eventId === "evt_late")?.outcome, "ignored");
  });

  test("an event nobody owns is acknowledged, not retried for ever, and stays open to be applied later", () => {
    const out = post(charged("lc_unknown", 1_000), "evt_u1");
    assert.ok(out.ok && !out.replayed && !out.matched);
    assert.equal(listLedger()[0].outcome, "unmatched");
    assert.equal(alreadyApplied("evt_u1"), false, "kept open");

    const { account } = owner("meera");
    account.reference = "lc_unknown"; // the link now exists
    const later = post(charged("lc_unknown", 1_000), "evt_u1");
    assert.ok(later.ok && later.matched);
    assert.equal(alreadyApplied("evt_u1"), true);
  });

  test("a tampered body changes nothing", () => {
    const { account } = owner("meera", { silentDays: 300 });
    const raw = JSON.stringify(halted(account.reference, "Declined"));
    const headers = new Headers({ "x-razorpay-signature": createHmac("sha256", SECRET).update(raw).digest("hex") });
    const out = handleWebhook(raw.replace("sub_1", "sub_2"), headers);
    assert.ok(!out.ok && out.status === 401);
    assert.equal(account.state, "active");
  });
});
