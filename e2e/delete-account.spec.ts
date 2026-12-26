import { test, expect } from "./support/fixtures";
import { gotoUnlocked, OWNER, resetServer, signUp } from "./support/app";

/** Settings → Delete my account (SCRUM-404). What the server forgets is in tests/unit/delete-account.test.ts. */
test.describe("Deleting the account", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
    await gotoUnlocked(page, "/settings");
    await page.getByRole("button", { name: "Delete my account", exact: true }).click();
  });

  test("says what is lost, asks for the password, and then this phone knows nobody", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await expect(page.getByText(/Your family will not receive your notes/)).toBeVisible();
    await expect(page.getByLabel("Your password, to show that it is you")).toHaveCount(0);

    await page.getByRole("button", { name: "I want to delete my account" }).click();
    await page.getByLabel("Your password, to show that it is you").fill("Not-My-Password-1");
    await page.getByRole("button", { name: "Delete my account for good" }).click();
    await expect(page.getByText("That is not your current password.")).toBeVisible();

    await page.getByLabel("Your password, to show that it is you").fill(OWNER.password);
    await page.getByRole("button", { name: "Delete my account for good" }).click();
    await expect(page.getByText("Your account is deleted.")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
    await page.getByRole("button", { name: "Finish" }).click();
    await page.waitForURL(/\/welcome/);
    await page.goto("/notes");
    await page.waitForURL(/\/welcome/);
  });

  test("can be thought better of", async ({ page }) => {
    await page.getByRole("button", { name: "I want to delete my account" }).click();
    await page.getByRole("button", { name: "Keep my account" }).click();
    await expect(page.getByRole("button", { name: "I want to delete my account" })).toBeVisible();
    await gotoUnlocked(page, "/notes");
    await expect(page.getByText(/BANKING/i).first()).toBeVisible();
  });
});

test("the terms and the privacy policy can be read before agreeing", async ({ page, request }) => {
  await resetServer(request);
  await page.goto("/welcome");
  await expect(page.getByRole("link", { name: "Read the terms" })).toHaveAttribute("href", /\/terms\/$/);
  await expect(page.getByRole("link", { name: "Read the privacy policy" })).toHaveAttribute("href", /\/privacy\/$/);
});
