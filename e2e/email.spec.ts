import { test, expect } from "./support/fixtures";
import { resetServer, signUp } from "./support/app";

/**
 * The console driver is what runs under test, so nothing leaves the machine.
 * What these specs check is that the app *composed and handed over* the right
 * message — which is the part that was missing entirely before.
 */
test.describe("Email delivery", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("the configuration is reported without ever exposing a key", async ({ api }) => {
    const res = await api.get("/api/email");
    expect(res.ok()).toBeTruthy();
    const body = await res.json();

    expect(body.status.driver).toBe("console");
    expect(body.status.ready).toBe(true);

    // `ready` says a key is present; the key itself must never be served.
    const serialised = JSON.stringify(body);
    expect(serialised).not.toMatch(/re_[A-Za-z0-9]/);
    expect(serialised).not.toMatch(/SG\.[A-Za-z0-9]/);
    expect(serialised.toLowerCase()).not.toContain("api_key");
  });

  test("naming a Witness sends them nothing from legaCrypt: their email comes from the Owner", async ({ api }) => {
    // The email holds their piece of the handover code. If legaCrypt sent it,
    // legaCrypt would hold every piece (the Authentication design page (Notion) §7).
    const created = await api.post("/api/witnesses", { data: { name: "Meera", email: "meera@example.com" } });
    expect((await created.json()).success).toBe(true);
    const outbox = (await (await api.get("/api/email")).json()).outbox as Array<{ to: string }>;
    expect(outbox.filter((e) => e.to === "meera@example.com")).toEqual([]);
  });

  test("the ladder is sent once, however many times the safety screen is read", async ({
    api,
  }) => {
    // Day 280 of a 365-day cycle sits in the gentle-reminder window, so the
    // ladder genuinely has something due. Without the send ledger, every read
    // of /api/heartbeat would post the whole ladder again.
    await api.post("/api/scheduler", { data: { action: "set", setToDay: 280 } });

    const first = await (await api.get("/api/heartbeat")).json();
    expect(first.emails.sent, "nothing was due, so this proves nothing").toBeGreaterThan(0);
    expect(first.emails.failed).toBe(0);

    const second = await (await api.get("/api/heartbeat")).json();
    const third = await (await api.get("/api/heartbeat")).json();
    expect(second.emails.sent).toBe(0);
    expect(third.emails.sent).toBe(0);
    expect(second.emails.skipped).toBeGreaterThan(0);

    // Sign-up and sign-in send their own codes; only the ladder counts here.
    const outbox = ((await (await api.get("/api/email")).json()).outbox as Array<{
      to: string;
      subject: string;
      idempotencyKey: string;
    }>).filter((e) => e.idempotencyKey.startsWith("ladder:"));
    expect(outbox.length).toBe(first.emails.sent);
    expect(outbox.every((e) => e.to === "owner@legacrypt.test")).toBe(true);
  });

  test("a paused account is not chased", async ({ api }) => {
    await api.post("/api/scheduler", { data: { action: "set", setToDay: 280 } });
    await api.patch("/api/settings", { data: { vacationDays: 30 } });

    const res = await (await api.get("/api/heartbeat")).json();
    expect(res.onVacation).toBe(true);
    expect(res.emails.attempted).toBe(0);

    const outbox = ((await (await api.get("/api/email")).json()).outbox as Array<{
      idempotencyKey: string;
    }>).filter((e) => e.idempotencyKey.startsWith("ladder:"));
    expect(outbox.length).toBe(0);
  });
});
