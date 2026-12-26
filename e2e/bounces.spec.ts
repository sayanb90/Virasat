import type { APIRequestContext } from "@playwright/test";
import { test, expect } from "./support/fixtures";
import { API_ORIGIN, OWNER, gotoUnlocked, resetServer, sendHolderEmail, signUp } from "./support/app";

/** As playwright.config.ts gives it to the server. */
const TOKEN = "for-the-e2e-tests-only-0123456789abcdef";

/** The provider reports on an email, as Brevo's webhook would. */
async function report(request: APIRequestContext, email: string, event: string, secondsFromNow = 0, token = TOKEN) {
  return request.post(`${API_ORIGIN}/api/email/webhook`, {
    headers: { Authorization: `Bearer ${token}` },
    data: { event, email, "message-id": `<${event}-${secondsFromNow}@relay.test>`, ts_event: Math.floor(Date.now() / 1000) + secondsFromNow, reason: "550 no such user" },
  });
}

test.describe("Emails that do not arrive", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("the Owner is told a Witness's address does not work, corrects it, and sends the email again", async ({ page, request }) => {
    await gotoUnlocked(page, "/witnesses");
    await page.getByRole("button", { name: /Name a Witness/i }).click();
    await page.getByLabel("Their name").fill("Priya");
    await page.getByLabel("Their email address").fill("priya@exampel.com");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await sendHolderEmail(page, "Priya");

    // Without the provider's token, nothing happens.
    expect((await report(request, "priya@exampel.com", "hard_bounce", 0, "made-up")).status()).toBe(401);
    await gotoUnlocked(page, "/notes");
    await expect(page.getByText("All well")).toBeVisible();
    await expect(page.getByText(/are not arriving/)).toBeHidden();

    expect((await report(request, "priya@exampel.com", "hard_bounce")).status()).toBe(200);
    await gotoUnlocked(page, "/notes");
    await expect(page.getByRole("heading", { name: "Our emails to Priya are not arriving" })).toBeVisible();
    await expect(page.getByText("Please look")).toBeVisible();
    await page.getByRole("link", { name: "Correct the address" }).click();

    const card = page.getByTestId("holder").filter({ hasText: "Priya" });
    await expect(card.getByText("This address does not work")).toBeVisible();
    await card.getByRole("button", { name: "Correct the address" }).click();
    await expect(card.getByRole("button", { name: "Save" })).toBeDisabled();
    await card.getByLabel("Their email address").fill(OWNER.email);
    await card.getByRole("button", { name: "Save" }).click();
    await expect(card.getByText(/your own address/)).toBeVisible();
    await card.getByLabel("Their email address").fill("priya@example.com");
    await card.getByRole("button", { name: "Save" }).click();

    await expect(card.getByText("priya@example.com")).toBeVisible();
    await expect(card.getByText("This address does not work")).toBeHidden();
    await expect(card.getByText("Email not sent yet")).toBeVisible();
    await expect(page.getByText("All well")).toBeVisible();
    await sendHolderEmail(page, "Priya");
  });

  test("the Owner is told when their own mailbox does not take our emails, until one arrives, and finds it in the security log", async ({ page, request }) => {
    await report(request, OWNER.email, "hard_bounce");
    await gotoUnlocked(page, "/notes");
    await expect(page.getByRole("heading", { name: "Our emails are not reaching you" })).toBeVisible();
    await expect(page.getByText(new RegExp(`We write to ${OWNER.email}`))).toBeVisible();

    await gotoUnlocked(page, "/audit");
    await expect(page.getByText("We are not taking your silence as a sign that something has happened.", { exact: false })).toBeVisible();

    await request.post(`${API_ORIGIN}/api/test/clock`, { data: { advanceMs: 60_000 } });
    await report(request, OWNER.email, "delivered", 30);
    await gotoUnlocked(page, "/notes");
    await expect(page.getByText("All well")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Our emails are not reaching you" })).toBeHidden();
  });

  test("the security log shows each reminder and whether it arrived, on a narrow phone too", async ({ page, request, api }) => {
    await api.post("/api/scheduler", { data: { action: "set", setToDay: 300 } });
    await api.get("/api/heartbeat");
    const { outbox } = await (await api.get("/api/email")).json();
    const sent = outbox.find((m: { idempotencyKey: string; status: string }) => m.idempotencyKey.startsWith("ladder:") && m.status === "sent");
    await request.post(`${API_ORIGIN}/api/email/webhook`, {
      headers: { Authorization: `Bearer ${TOKEN}` },
      data: { event: "delivered", email: OWNER.email, "message-id": sent.providerId, ts_event: Math.floor(Date.now() / 1000) },
    });
    await page.setViewportSize({ width: 360, height: 740 });
    await gotoUnlocked(page, "/audit");
    const entry = page.getByRole("listitem").filter({ hasText: "We asked if you are well" });
    await expect(entry.getByText("We sent an email to your address. It arrived.")).toBeVisible();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBe(0);
  });
});
