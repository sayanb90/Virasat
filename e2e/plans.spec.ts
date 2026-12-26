import type { Page, Route } from "@playwright/test";
import { test, expect } from "./support/fixtures";
import { API_ORIGIN, gotoUnlocked, resetServer, signUp } from "./support/app";
import { listPlans } from "../lib/billing/plans";
import type { Subscription } from "../lib/billing/purchase";

/**
 * Choosing and stopping a plan (SCRUM-316). The test server has billing off,
 * as at launch, so the first tests use it as it is. The rest play a server
 * with billing on: what the routes really do is in
 * tests/unit/billing-purchase.test.ts.
 */
const PAID_UNTIL = "2027-03-15T10:00:00.000Z";
const full = { access: "full", release: "armed", billing: "on" } as unknown as Subscription["effects"];
const NONE: Subscription = { state: "active", lifetime: false, plan: null, market: null, paidUntil: null, renews: false, effects: full };
const MONTHLY: Subscription = { ...NONE, plan: "monthly", market: "india", paidUntil: PAID_UNTIL, renews: true };

const json = (route: Route, body: unknown, status = 200) =>
  route.fulfill({ status, json: body, headers: { "access-control-allow-origin": "*", "access-control-allow-headers": "*" } });

/** A server with billing on. `now` is what the Owner has; tests change it. */
async function billingOn(page: Page, now: { has: Subscription }) {
  const bought: string[] = [];
  await page.route("**/api/billing/web/**", (route) => {
    const what = route.request().url().split("/").pop();
    if (what === "start") return json(route, { success: true, sent: true });
    if (what === "verify") {
      return route.request().postDataJSON().code === "123456"
        ? json(route, { success: true, token: "ticket" })
        : json(route, { success: false, error: "That code is not right. Please check the email and try again." }, 400);
    }
    if (route.request().headers().authorization !== "Bearer ticket") return json(route, { success: false, error: "Please ask for a new code to go on." }, 401);
    if (what === "checkout") {
      bought.push(route.request().postDataJSON().plan);
      return json(route, { success: true, url: `${API_ORIGIN}/api/health` });
    }
    if (what === "cancel") {
      now.has = { ...now.has, renews: false };
      return json(route, { success: true, ...now.has });
    }
    return json(route, { success: true, email: "meera@example.com", language: "en", subscription: now.has, market: "india", plans: listPlans("india"), purchasable: true });
  });
  await page.route("**/api/billing/subscription", (route) => json(route, { success: true, on: true, subscription: now.has }));
  await page.route("**/api/billing/cancel", (route) => {
    now.has = { ...now.has, renews: false };
    return json(route, { success: true, ...now.has });
  });
  return bought;
}

async function openPlans(page: Page) {
  await page.goto("/plans");
  await page.getByLabel("Email address").fill("meera@example.com");
  await page.getByRole("button", { name: "Send me a code" }).click();
  await page.getByLabel("The code from the email").fill("123456");
  await page.getByRole("button", { name: "Continue" }).click();
}

const noSidewaysScroll = (page: Page) =>
  page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth);

test.describe("While legaCrypt is free", () => {
  test.beforeEach(async ({ request }) => resetServer(request));

  test("the app shows nothing about plans, and the website says there is nothing to pay", async ({ page }) => {
    await signUp(page);
    await gotoUnlocked(page, "/settings");
    await expect(page.getByRole("button", { name: /Check-in interval/ })).toBeVisible();
    await expect(page.getByText(/plan/i)).toHaveCount(0);

    await page.goto(`${API_ORIGIN}/plans`);
    await page.getByLabel("Email address").fill("owner@legacrypt.test");
    await page.getByRole("button", { name: "Send me a code" }).click();
    await expect(page.getByText("legaCrypt is free at the moment, so there is nothing to pay.")).toBeVisible();
  });
});

test.describe("The plans page", () => {
  test("prices include the tax, and a plan counts only once the server says it is paid", async ({ page, context }) => {
    const now = { has: NONE };
    const bought = await billingOn(page, now);
    await openPlans(page);
    await expect(page.getByText("₹23.60 a month")).toBeVisible();
    await expect(page.getByText("₹20 and 18% GST")).toBeVisible();
    await expect(page.getByText("₹259.60 a year")).toBeVisible();
    await expect(page.getByText("₹2,950, once")).toBeVisible();

    await page.getByRole("button", { name: "Choose monthly" }).click();
    await expect(page.getByText("It is taken every month until you stop it.")).toBeVisible();
    const [tab] = await Promise.all([context.waitForEvent("page"), page.getByRole("link", { name: "Go to the payment page" }).click()]);
    await tab.close();
    expect(bought).toEqual(["monthly"]);
    await expect(page.getByText(/When you have paid, come back here/)).toBeVisible();
    await expect(page.getByText("Thank you. Your plan is in place.")).toHaveCount(0);

    now.has = MONTHLY;
    await expect(page.getByText("Thank you. Your plan is in place.")).toBeVisible();
    await expect(page.getByText("You have the monthly plan.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Choose yearly" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Choose for life" })).toBeVisible();
  });

  test("a wrong code is said plainly, and an ended visit asks for a new code", async ({ page }) => {
    await billingOn(page, { has: NONE });
    await page.goto("/plans");
    await page.getByLabel("Email address").fill("meera@example.com");
    await page.getByRole("button", { name: "Send me a code" }).click();
    await page.getByLabel("The code from the email").fill("000000");
    await page.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByText("That code is not right.", { exact: false })).toBeVisible();
    await page.getByLabel("The code from the email").fill("123456");
    await page.getByRole("button", { name: "Continue" }).click();
    await page.route("**/api/billing/web/checkout", (route) => json(route, { success: false, error: "Please ask for a new code to go on." }, 401));
    await page.getByRole("button", { name: "Choose yearly" }).click();
    await expect(page.getByText("Please ask for a new code to go on.")).toBeVisible();
    await expect(page.getByLabel("Email address")).toBeVisible();
  });

  test("coming back from Razorpay promises nothing", async ({ page }) => {
    await page.goto("/plans?razorpay_payment_link_id=plink_1&razorpay_payment_link_status=paid");
    await expect(page.getByText(/If the payment went through/)).toBeVisible();
  });

  test("fits a 360 px phone", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await billingOn(page, { has: NONE });
    await openPlans(page);
    await expect(page.getByText("₹2,950, once")).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
    await page.getByRole("button", { name: "Choose for life" }).click();
    await expect(page.getByText("This is one payment. Nothing more is ever taken.")).toBeVisible();
    expect(await noSidewaysScroll(page)).toBe(true);
  });
});

test.describe("The plan in the app", () => {
  test.beforeEach(async ({ request }) => resetServer(request));

  test("Settings shows it and can stop it, after asking, and has no link to buy one", async ({ page }) => {
    const now = { has: MONTHLY };
    await billingOn(page, now);
    await signUp(page);
    await gotoUnlocked(page, "/settings");
    await page.getByRole("button", { name: /Your plan/ }).click();
    await expect(page.getByText("It is paid until 15 March 2027, and renews by itself.")).toBeVisible();
    await expect(page.getByText("Your bank or UPI app tells you before each payment is taken.")).toBeVisible();
    await expect(page.locator('a[href*="plans"]')).toHaveCount(0);

    await page.getByRole("button", { name: "Stop my plan" }).click();
    await page.getByRole("button", { name: "Keep my plan" }).click();
    expect(now.has.renews).toBe(true);
    await page.getByRole("button", { name: "Stop my plan" }).click();
    await page.getByRole("button", { name: "Yes, stop my plan" }).click();
    await expect(page.getByText("You have stopped it, so nothing more will be taken.")).toBeVisible();
    await expect(page.getByText(/Everything works until 15 March 2027/)).toBeVisible();
  });

  for (const [state, says] of [
    ["past_due", /Soon you may not be able to add or change notes/],
    ["grace", /You can read your notes, but not add or change them, because your plan has ended/],
    ["preserved", /You can read your notes, but not add or change them, because your plan has ended/],
  ] as const) {
    test(`${state}: every screen says what the Owner can still do, and threatens nothing`, async ({ page }) => {
      await page.setViewportSize({ width: 360, height: 740 });
      const now = { has: { ...MONTHLY, state } as Subscription };
      await billingOn(page, now);
      await signUp(page);
      for (const path of ["/notes", "/backup"]) {
        await gotoUnlocked(page, path);
        await expect(page.getByText(says)).toBeVisible();
        await expect(page.getByText(/Nothing is deleted, and your family will still receive your notes/)).toBeVisible();
        expect(await noSidewaysScroll(page)).toBe(true);
      }
      await expect(page.getByRole("button", { name: /delete/i })).toHaveCount(0);
    });
  }

  test("a paid plan shows no banner", async ({ page }) => {
    await billingOn(page, { has: MONTHLY });
    await signUp(page);
    await gotoUnlocked(page, "/settings");
    await expect(page.getByRole("button", { name: /Your plan/ })).toBeVisible();
    await expect(page.getByText(/your plan has ended/)).toHaveCount(0);
  });
});
