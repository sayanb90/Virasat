import { test, expect } from "./support/fixtures";
import { createHmac } from "node:crypto";
import { resetServer, signUpViaApi } from "./support/app";

/**
 * The stub driver runs under test, so no money moves and no provider is
 * contacted. What these specs prove is the part that must never be wrong:
 * an unsigned or tampered webhook changes nothing, and a retried one is not
 * applied twice.
 */
const SECRET = "stub-webhook-secret";

function sign(body: string): string {
  return createHmac("sha256", SECRET).update(body, "utf8").digest("hex");
}

function event(id: string, type = "payment.captured") {
  return JSON.stringify({ id, event: type, reference: "acct-42" });
}

test.describe("Billing webhooks", () => {
  test.beforeEach(async ({ request }) => {
    await resetServer(request);
    // The billing status is an Owner's screen; the webhook itself is public.
    await signUpViaApi(request);
  });

  test("configuration is reported without ever exposing a credential", async ({ api }) => {
    const res = await api.get("/api/billing");
    expect(res.ok()).toBeTruthy();
    const body = await res.json();

    expect(body.status.driver).toBe("stub");
    expect(body.status.ready).toBe(true);

    const serialised = JSON.stringify(body);
    expect(serialised).not.toMatch(/rzp_live/);
    expect(serialised).not.toMatch(/whsec_/);
    expect(serialised.toLowerCase()).not.toContain("key_secret");
  });

  test("an unsigned webhook is refused", async ({ request }) => {
    const res = await request.post("/api/billing/webhook", {
      headers: { "content-type": "application/json" },
      data: event("evt_unsigned"),
    });
    expect(res.status()).toBe(401);
  });

  test("a tampered body is refused even with a valid-looking signature", async ({ request, api }) => {
    const original = event("evt_tampered");
    const signature = sign(original);

    const res = await request.post("/api/billing/webhook", {
      headers: { "content-type": "application/json", "x-stub-signature": signature },
      // Same signature, different body — the exact shape of an attack.
      data: original.replace("acct-42", "acct-99"),
    });
    expect(res.status()).toBe(401);

    const { ledger } = await (await api.get("/api/billing")).json();
    expect(ledger.filter((e: { outcome: string }) => e.outcome === "applied")).toHaveLength(0);
  });

  test("a genuine webhook is accepted, and a retry of it is not processed again", async ({
    request,
    api,
  }) => {
    const body = event("evt_genuine", "subscription.authenticated");
    const headers = { "content-type": "application/json", "x-stub-signature": sign(body) };

    const first = await request.post("/api/billing/webhook", { headers, data: body });
    expect(first.status()).toBe(200);
    expect((await first.json()).replayed).toBeFalsy();

    // Providers retry. The same event must not be applied twice.
    const second = await request.post("/api/billing/webhook", { headers, data: body });
    expect(second.status()).toBe(200);
    expect((await second.json()).replayed).toBe(true);

    const { ledger } = await (await api.get("/api/billing")).json();
    expect(ledger.map((e: { outcome: string }) => e.outcome)).toEqual(["replayed", "ignored"]);
  });

  test("a genuine payment that belongs to no account is acknowledged, credits nobody, and stays open", async ({
    request,
    api,
  }) => {
    const body = event("evt_unowned");
    const headers = { "content-type": "application/json", "x-stub-signature": sign(body) };
    for (let i = 0; i < 2; i += 1) {
      const res = await request.post("/api/billing/webhook", { headers, data: body });
      // 200, or the provider would retry for a day and then switch the webhook off.
      expect(res.status()).toBe(200);
      expect(await res.json()).toMatchObject({ success: true, matched: false });
    }
    const { ledger } = await (await api.get("/api/billing")).json();
    expect(ledger.map((e: { outcome: string }) => e.outcome)).toEqual(["unmatched", "unmatched"]);
  });
});
