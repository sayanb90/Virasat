/**
 * Buying, keeping and stopping a plan (SCRUM-316), through the real routes
 * and the real Razorpay driver, with Razorpay's API played by a fake fetch
 * and its webhooks signed as it signs them.
 */
import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { authStore } from "@/lib/auth/store";
import { advanceClockForTesting, now, resetClockForTesting } from "@/lib/auth/clock";
import { resetRateLimitsForTesting } from "@/lib/auth/rateLimit";
import { resetVaultsForTesting, vaultFor } from "@/lib/state/mockDatabase";
import { getBillingAccount, resetBillingAccounts } from "@/lib/billing/accounts";
import { resetLedger } from "@/lib/billing/ledger";
import { closeVisitsForTesting } from "@/lib/billing/visit";
import { listOutbox, resetOutbox } from "@/lib/email/outbox";
import { runCheckInJob } from "@/lib/jobs/daily";
import * as start from "@/app/api/billing/web/start/route";
import * as verify from "@/app/api/billing/web/verify/route";
import * as account from "@/app/api/billing/web/account/route";
import * as checkout from "@/app/api/billing/web/checkout/route";
import * as webCancel from "@/app/api/billing/web/cancel/route";
import * as webhook from "@/app/api/billing/webhook/route";
import * as settings from "@/app/api/settings/route";
import { quietConsole } from "./harness";

const EMAIL = "meera@example.com";
const DAY = 86_400_000;
const ENV: Record<string, string> = {
  BILLING_DRIVER: "razorpay",
  RAZORPAY_KEY_ID: "k",
  RAZORPAY_KEY_SECRET: "s",
  RAZORPAY_WEBHOOK_SECRET: "w",
  RAZORPAY_PLAN_INDIA_MONTHLY: "plan_in_m",
  RAZORPAY_PLAN_INDIA_YEARLY: "plan_in_y",
  RAZORPAY_PLAN_INTL_MONTHLY: "plan_us_m",
  APP_URL: "https://legacrypt.test",
};
let restore: () => void;
let sent: Array<{ path: string; method: string; body: Record<string, unknown> }>;
let answer: (path: string, method: string) => { status?: number; body: unknown };
const realFetch = globalThis.fetch;
let made = 0;

beforeEach(() => {
  restore = quietConsole();
  authStore.resetForTesting();
  authStore.captureCodesForTesting = true;
  resetVaultsForTesting();
  resetOutbox();
  resetLedger();
  resetBillingAccounts();
  resetClockForTesting();
  resetRateLimitsForTesting();
  closeVisitsForTesting();
  Object.assign(process.env, ENV);
  sent = [];
  answer = (path) =>
    path === "/subscriptions"
      ? { body: { id: `sub_${++made}`, status: "created", short_url: `https://rzp.test/s${made}` } }
      : path === "/payment_links"
        ? { body: { id: `plink_${++made}`, short_url: `https://rzp.test/l${made}` } }
        : { body: { id: path.split("/")[2], status: "cancelled" } };
  globalThis.fetch = (async (url: string, init?: RequestInit) => {
    const path = String(url).replace("https://api.razorpay.com/v1", "");
    assert.ok(path.startsWith("/"), `unexpected request to ${url}`);
    const method = init?.method ?? "GET";
    sent.push({ path, method, body: init?.body ? JSON.parse(String(init.body)) : {} });
    const { status = 200, body } = answer(path, method);
    return new Response(JSON.stringify(body), { status });
  }) as typeof fetch;
  authStore.addUser({ id: "meera", name: "Meera", email: EMAIL, country: "IN" } as never);
  vaultFor("meera").checkIn();
});
afterEach(() => {
  globalThis.fetch = realFetch;
  for (const k of Object.keys(ENV)) delete process.env[k];
  resetClockForTesting();
  restore();
});

const call = async (handler: (req: Request) => Promise<Response>, body?: unknown, token?: string) => {
  const res = await handler(
    new Request("http://legacrypt.test/api/x", {
      method: body === undefined ? "GET" : "POST",
      headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    })
  );
  return { status: res.status, ...((await res.json()) as Record<string, never>) } as { status: number } & Record<string, never>;
};
async function visit(email = EMAIL): Promise<string> {
  assert.equal((await call(start.POST, { email })).status, 200);
  const r = await call(verify.POST, { email, code: authStore.lastCodesForTesting.get(email) });
  assert.equal(r.status, 200);
  return r.token;
}
const buy = async (plan: string, token: string) => call(checkout.POST, { plan }, token);
const mine = () => getBillingAccount("meera")!;

/** Razorpay tells us something, signed. */
async function hook(event: string, payload: Record<string, unknown>, at: Date = now()) {
  const raw = JSON.stringify({
    event,
    created_at: Math.floor(at.getTime() / 1000),
    payload: Object.fromEntries(Object.entries(payload).map(([k, entity]) => [k, { entity }])),
  });
  const res = await webhook.POST(
    new Request("http://legacrypt.test/api/billing/webhook", {
      method: "POST",
      body: raw,
      headers: { "x-razorpay-signature": createHmac("sha256", "w").update(raw).digest("hex") },
    })
  );
  assert.equal(res.status, 200);
  await new Promise((r) => setTimeout(r, 5)); // the follow-ups run after the answer
  return res.json() as Promise<{ matched: boolean }>;
}
const seconds = (d: Date) => Math.floor(d.getTime() / 1000);
/** The subscription in `checkout` is approved and charged for `days`. */
async function pay(days: number, id = mine().checkout!.providerId) {
  const notes = { legacrypt_reference: mine().reference };
  await hook("subscription.authenticated", { subscription: { id, notes } });
  await hook("subscription.charged", {
    subscription: { id, notes, current_end: seconds(new Date(now().getTime() + days * DAY)) },
    payment: { id: `pay_${id}_${++made}`, amount: 23_60, currency: "INR" },
  });
}

describe("the way in to the plans page", () => {
  test("is an emailed code, and an unknown address gets exactly the same answers", async () => {
    const known = await call(start.POST, { email: EMAIL });
    const unknown = await call(start.POST, { email: "nobody@example.com" });
    assert.deepEqual(unknown, known);
    assert.deepEqual(listOutbox().map((m) => m.to), [EMAIL], "and no email is sent to a stranger");
    assert.deepEqual(
      await call(verify.POST, { email: "nobody@example.com", code: "000000" }),
      await call(verify.POST, { email: EMAIL, code: "000000" })
    );
  });

  test("opens the plan and nothing else, for half an hour", async () => {
    const token = await visit();
    const page = await call(account.GET, undefined, token);
    assert.equal(page.email, EMAIL);
    assert.equal((await call(settings.GET, undefined, token)).status, 401, "not the settings, nor anything of the app");
    assert.equal((await call(account.GET)).status, 401);
    advanceClockForTesting(31 * 60_000);
    assert.equal((await call(account.GET, undefined, token)).status, 401);
    assert.equal((await buy("monthly", token)).status, 401);
  });

  test("is closed while legaCrypt is free, and nobody is emailed", async () => {
    const token = await visit();
    resetOutbox();
    process.env.BILLING_DRIVER = "stub";
    assert.equal((await call(start.POST, { email: EMAIL })).status, 409);
    assert.equal((await buy("monthly", token)).status, 409);
    assert.equal((await call(account.GET, undefined, token)).purchasable, false);
    assert.equal(listOutbox().length, 0);
    assert.equal(sent.length, 0);
  });
});

describe("buying a plan", () => {
  test("makes the payment page Razorpay expects, and gives nothing until it is paid", async () => {
    const token = await visit();
    const r = await buy("monthly", token);
    assert.match(r.url, /^https:\/\/rzp\.test\/s/);
    const [request] = sent;
    assert.equal(request.path, "/subscriptions");
    assert.deepEqual(request.body, {
      plan_id: "plan_in_m",
      customer_notify: true,
      total_count: 360,
      notes: { legacrypt_reference: mine().reference },
    });
    assert.ok(!JSON.stringify(sent).includes(EMAIL) && !JSON.stringify(sent).includes("meera"), "Razorpay is not told who it is");
    const before = (await call(account.GET, undefined, token)).subscription as Record<string, unknown>;
    assert.equal(before.plan, null);
    assert.equal(before.renews, false);

    await pay(30);
    const after = (await call(account.GET, undefined, token)).subscription as Record<string, unknown>;
    assert.equal(after.plan, "monthly");
    assert.equal(after.renews, true);
    assert.ok(Math.abs(Date.parse(String(after.paidUntil)) - (now().getTime() + 30 * DAY)) < 2000);
  });

  test("offers the page already open again, and charges by country, never by what the page sends", async () => {
    const token = await visit();
    const first = await buy("monthly", token);
    assert.equal((await buy("monthly", token)).url, first.url);
    assert.equal(sent.length, 1);
    authStore.users.get("meera")!.country = "US" as never;
    await buy("monthly", token);
    assert.equal(sent[1].body.plan_id, "plan_us_m");
    assert.equal((await buy("weekly", token)).status, 400);
    assert.equal((await buy("yearly", token)).status, 502, "no plan id is configured for it: said plainly, nothing charged");
  });

  test("a lifetime purchase is one payment of the full price, and stops the plan before it", async () => {
    const token = await visit();
    await buy("monthly", token);
    await pay(30);
    const old = mine().providerSubscriptionId!;
    assert.equal((await buy("lifetime", token)).status, 200);
    const link = sent.at(-1)!;
    assert.equal(link.path, "/payment_links");
    assert.equal(link.body.amount, 2_950_00);
    assert.equal(link.body.callback_url, "https://legacrypt.test/plans");
    assert.ok(String(link.body.reference_id).length <= 40);

    const notes = { legacrypt_reference: mine().reference };
    await hook("payment_link.paid", { payment_link: { id: "plink", notes }, payment: { id: "pay_small", amount: 100, currency: "INR" } });
    assert.equal(mine().lifetime, false, "a smaller amount buys nothing for life");
    await hook("payment_link.paid", { payment_link: { id: "plink", notes }, payment: { id: "pay_full", amount: 2_950_00, currency: "INR" } });
    assert.equal(mine().lifetime, true);
    assert.deepEqual(sent.at(-1), { path: `/subscriptions/${old}/cancel`, method: "POST", body: { cancel_at_cycle_end: false } });
    const s = (await call(account.GET, undefined, token)).subscription as Record<string, unknown>;
    assert.deepEqual([s.plan, s.lifetime, s.renews, s.paidUntil], ["lifetime", true, false, null]);
    assert.equal((await buy("monthly", token)).status, 409);
  });

  test("nobody pays for two plans: a second is refused, and one that slips through replaces the first", async () => {
    const token = await visit();
    await buy("monthly", token);
    const first = mine().checkout!.providerId;
    await buy("yearly", token); // both pages are open now
    const second = mine().checkout!.providerId;
    await pay(30, first);
    assert.equal((await buy("yearly", token)).status, 409);
    await pay(365, second);
    assert.equal(mine().providerSubscriptionId, second);
    assert.equal(mine().plan, "yearly");
    assert.ok(sent.some((r) => r.path === `/subscriptions/${first}/cancel`), "the first is stopped at Razorpay");
    assert.deepEqual(mine().replaced, []);
  });

  test("when Razorpay cannot be reached, says so and remembers nothing", async () => {
    const token = await visit();
    answer = () => ({ status: 500, body: { error: { description: "secret internals" } } });
    const r = await buy("monthly", token);
    assert.equal(r.status, 502);
    assert.ok(!JSON.stringify(r).includes("secret internals"));
    assert.equal(mine().checkout, undefined);
  });
});

describe("stopping a plan", () => {
  async function paidFor(days: number) {
    const token = await visit();
    await buy("monthly", token);
    await pay(days);
    return token;
  }

  test("stops the charges at once and keeps what was paid for; then the account is read-only", async () => {
    const token = await paidFor(30);
    const id = mine().providerSubscriptionId!;
    const r = await call(webCancel.POST, {}, token);
    assert.equal(r.status, 200);
    assert.deepEqual(sent.at(-1), { path: `/subscriptions/${id}/cancel`, method: "POST", body: { cancel_at_cycle_end: false } });
    assert.equal(r.renews, false);
    assert.equal((r.effects as { access: string }).access, "full");
    await hook("subscription.cancelled", { subscription: { id } });

    advanceClockForTesting(29 * DAY);
    vaultFor("meera").checkIn();
    await runCheckInJob();
    assert.equal(mine().state, "active", "day 29 of 30");
    advanceClockForTesting(2 * DAY);
    vaultFor("meera").checkIn();
    await runCheckInJob();
    assert.equal(mine().state, "grace");
    assert.equal(sent.filter((x) => x.path.endsWith("/cancel")).length, 1, "nothing is cancelled twice");
  });

  test("a silent Owner's account is held, not treated as abandoned", async () => {
    const token = await paidFor(1);
    await call(webCancel.POST, {}, token);
    vaultFor("meera").simulatedElapsedDays = 340;
    advanceClockForTesting(2 * DAY);
    await runCheckInJob();
    assert.equal(mine().state, "preserved");
  });

  test("another plan bought meanwhile starts when the paid time ends, and nothing lapses in between", async () => {
    const token = await paidFor(30);
    await call(webCancel.POST, {}, token);
    const until = mine().paidUntil!;
    assert.equal((await buy("yearly", token)).status, 200);
    assert.equal(sent.at(-1)!.body.start_at, until);
    const id = mine().checkout!.providerId;
    await hook("subscription.authenticated", { subscription: { id, notes: { legacrypt_reference: mine().reference } } });
    assert.equal(mine().plan, "yearly");
    advanceClockForTesting(31 * DAY);
    vaultFor("meera").checkIn();
    await runCheckInJob();
    assert.equal(mine().state, "active");
  });

  test("Razorpay refusing because it is already over counts as stopped; any other refusal is told to the Owner", async () => {
    const token = await paidFor(30);
    answer = (path, method) => (method === "GET" ? { body: { id: path, status: "active" } } : { status: 400, body: { error: { description: "no" } } });
    assert.equal((await call(webCancel.POST, {}, token)).status, 502);
    assert.equal(mine().subscriptionEndedAt, undefined, "still running, and says so");
    answer = (path, method) => (method === "GET" ? { body: { id: path, status: "expired" } } : { status: 400, body: { error: { description: "no" } } });
    assert.equal((await call(webCancel.POST, {}, token)).status, 200);
    assert.equal((await call(webCancel.POST, {}, token)).status, 409, "nothing left to stop");
  });
});
