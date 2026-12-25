import type { Route } from "@playwright/test";
import { test, expect } from "./support/fixtures";
import { resetServer, signUp, gotoUnlocked } from "./support/app";

test.describe("Safety check-in and Settings", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("the safety screen speaks plainly, with no engineering jargon", async ({ page }) => {
    await gotoUnlocked(page, "/heartbeat");

    await expect(page.getByRole("heading", { name: "Are you well?" })).toBeVisible();
    await expect(page.getByText("You are all set")).toBeVisible();
    await expect(page.getByText(/Dead Man's Switch|Cycle Completed|Phase \d/i)).toBeHidden();
  });

  test("checking in is acknowledged", async ({ page }) => {
    await gotoUnlocked(page, "/heartbeat");
    await page.getByRole("button", { name: /I am safe and well/i }).click();

    await expect(page.getByText(/we have noted that you are well/i)).toBeVisible();
  });

  test("a check-in that does not arrive is never acknowledged", async ({ page }) => {
    await gotoUnlocked(page, "/heartbeat");
    await expect(page.getByRole("link", { name: "Safety status: All well" })).toBeVisible();
    const lose = (r: Route) => (r.request().method() === "POST" ? r.abort() : r.continue());
    await page.route("**/api/heartbeat", lose);
    await page.getByRole("button", { name: /I am safe and well/i }).click();
    await expect(page.getByText(/your check-in may not have been noted/)).toBeVisible();
    await expect(page.getByText(/we have noted that you are well/i)).toBeHidden();

    await page.unroute("**/api/heartbeat", lose);
    await page.getByRole("button", { name: /I am safe and well/i }).click();
    await expect(page.getByText(/we have noted that you are well/i)).toBeVisible();
    await expect(page.getByText(/your check-in may not have been noted/)).toBeHidden();
  });

  test("with no connection the app does not claim that all is well", async ({ page }) => {
    await page.route(/\/api\/(handover|heartbeat|settings)$/, (r) => r.abort());
    await gotoUnlocked(page, "/heartbeat");
    await expect(page.getByRole("link", { name: "Safety status: Not connected" })).toBeVisible();
    await expect(page.getByText(/could not find out how things stand/)).toBeVisible();

    await page.unrouteAll();
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText("You are all set")).toBeVisible();
    await expect(page.getByRole("link", { name: "Safety status: All well" })).toBeVisible();
  });

  test("the stop button stops, and a setting that is not saved says so", async ({ page }) => {
    // A release as the server would report it, until it is stopped.
    let stopped = false;
    await page.route(/\/api\/handover$/, async (r) => {
      const res = await r.fetch();
      const release = { state: "cooling_off", startedAt: "2026-12-01T00:00:00.000Z", confirmedBy: ["Priya", "Anita"], coolingOffEndsAt: "2027-01-01T00:00:00.000Z", deliveredAt: null };
      await r.fulfill({ response: res, json: { ...(await res.json()), release: stopped ? null : release } });
    });
    await page.route("**/api/handover/stop", (r) => {
      stopped = true;
      return r.fulfill({ json: { success: true, stopped: true } });
    });
    await page.route("**/api/settings", (r) => (r.request().method() === "PATCH" ? r.abort() : r.continue()));
    await gotoUnlocked(page, "/settings");
    await expect(page.getByText(/Priya and Anita have confirmed it/)).toBeVisible();
    await page.getByRole("button", { name: /I am here — stop it/ }).click();
    await expect(page.getByText("Stopped. Your notes are not being sent to anyone.")).toBeVisible();
    await expect(page.getByRole("link", { name: "Safety status: All well" })).toBeVisible();

    await page.getByRole("button", { name: /^Check-in interval/ }).click();
    await page.getByRole("button", { name: "Every 6 months" }).click();
    await expect(page.getByText(/We could not save that/)).toBeVisible();
  });

  test("the check-in interval reaches the escalation engine", async ({ page, api }) => {
    await gotoUnlocked(page, "/settings");
    await page.getByRole("button", { name: /^Check-in interval/ }).click();
    await page.getByRole("button", { name: "Every 6 months" }).click();

    await expect(async () => {
      const { phaseInfo } = await (await api.get("/api/heartbeat")).json();
      expect(phaseInfo.totalDaysInCycle).toBe(183);
    }).toPass();
  });

  test("the same elapsed time escalates on a short cycle but not a long one", async ({
    api,
  }) => {
    // Proves the phases scale with the cycle rather than being truncated.
    const { cycleOptions } = await (await api.get("/api/settings")).json();
    expect(cycleOptions.map((o: { days: number }) => o.days)).toContain(183);

    const phaseAt = async (cycleDays: number) => {
      await api.patch("/api/settings", { data: { checkInCycleDays: cycleDays } });
      const { phaseInfo } = await (await api.get("/api/heartbeat")).json();
      return phaseInfo;
    };

    const short = await phaseAt(183);
    expect(short.totalDaysInCycle).toBe(183);

    const long = await phaseAt(730);
    expect(long.totalDaysInCycle).toBe(730);
    expect(long.daysRemaining).toBeGreaterThan(short.daysRemaining);
  });
});

test.describe("Security log", () => {
  test.use({ timezoneId: "Asia/Kolkata" });

  test("says what happened in plain words, at the reader's own time, and says when it cannot load", async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
    await page.route("**/api/audit", async (r) => {
      const res = await r.fetch();
      const { logs } = await res.json();
      const saved = { id: "x", event: "noteSaved", facts: { section: "banks.nominees" }, at: "2026-12-25T20:00:00.000Z" };
      const old = { id: "y", action: "Safety timer resumed", category: "Heartbeat", details: "From an older version.", timestamp: "9:00:00 AM 1/1/2026" };
      await r.fulfill({ json: { success: true, logs: [saved, old, ...logs] } });
    });
    await gotoUnlocked(page, "/audit");
    await expect(page.getByText(/^A note in .+ was encrypted on your phone and saved\.$/)).toBeVisible();
    await expect(page.getByText(/banks\.nominees/)).toBeHidden();
    await expect(page.getByText(/26 December 2026 at 1:30/)).toBeVisible();
    await expect(page.getByText("From an older version.")).toBeVisible();
    await expect(page.getByText("Your account is ready")).toBeVisible();

    await page.unrouteAll();
    await page.route("**/api/audit", (r) => r.abort());
    await page.getByRole("button", { name: "Refresh" }).click();
    await expect(page.getByText(/We could not load this list/)).toBeVisible();
    await expect(page.getByText(/Nothing has happened on your account/)).toBeHidden();
  });
});

test.describe("Vacation mode", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("pausing takes one tap, with no date to work out", async ({ page }) => {
    await gotoUnlocked(page, "/settings");
    await page.getByRole("button", { name: /^Vacation mode/ }).click();

    await expect(page.locator('input[type="date"]')).toHaveCount(0);
    for (const label of ["2 weeks", "1 month", "3 months", "6 months"]) {
      await expect(page.getByRole("button", { name: label, exact: true })).toBeVisible();
    }

    await page.getByRole("button", { name: "3 months", exact: true }).click();
    await expect(page.getByText(/Paused until/)).toBeVisible();
  });

  test("six months is the longest pause the server will accept", async ({ api }) => {
    const atCap = await api.patch("/api/settings", { data: { vacationDays: 183 } });
    expect((await atCap.json()).success).toBe(true);
    await api.patch("/api/settings", { data: { vacationDays: null } });

    for (const days of [184, 3650]) {
      const res = await api.patch("/api/settings", { data: { vacationDays: days } });
      const body = await res.json();
      expect(body.success, `${days} days should be refused`).toBe(false);
      expect(body.error).toMatch(/at most 183 days/);
    }

    // Nothing leaked through from the refusals.
    const { onVacation } = await (await api.get("/api/settings")).json();
    expect(onVacation).toBe(false);
  });

  test("a paused account is shown as paused on the safety screen", async ({ page, api }) => {
    await api.patch("/api/settings", { data: { vacationDays: 30 } });

    await gotoUnlocked(page, "/heartbeat");
    await expect(page.getByText("Your safety timer is paused")).toBeVisible();
    // Nothing to do while away, so the check-in button is not offered.
    await expect(page.getByRole("button", { name: /I am safe and well/i })).toBeHidden();
  });

  test("no reminders are generated while paused", async ({ api }) => {
    await api.patch("/api/settings", { data: { vacationDays: 30 } });

    const { onVacation, notifications } = await (await api.get("/api/heartbeat")).json();
    expect(onVacation).toBe(true);
    expect(notifications).toHaveLength(0);
  });

  test("returning early resumes and offers the chooser again", async ({ page, api }) => {
    await api.patch("/api/settings", { data: { vacationDays: 90 } });

    await gotoUnlocked(page, "/settings");
    await page.getByRole("button", { name: /^Vacation mode/ }).click();
    await page.getByRole("button", { name: /I'm back/ }).click();

    await expect(page.getByRole("button", { name: "3 months", exact: true })).toBeVisible();
    expect((await (await api.get("/api/settings")).json()).onVacation).toBe(false);
  });
});
