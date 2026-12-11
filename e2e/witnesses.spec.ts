import { test, expect } from "./support/fixtures";
import { gotoUnlocked, inbox, resetServer, sendHolderEmail, signUp, unlockIfNeeded } from "./support/app";

test.describe("Witnesses", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("a Witness is named, sent their email from the Owner's own mail, and can check their link works", async ({
    page,
    browser,
    request,
  }) => {
    await gotoUnlocked(page, "/witnesses");
    await expect(page.getByText("You have not named a Witness yet")).toBeVisible();

    await page.getByRole("button", { name: /Name a Witness/i }).click();
    await page.getByLabel("Their name").fill("Meera");
    await page.getByLabel("Their email address").fill("meera@example.com");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText("Email not sent yet")).toBeVisible();
    await expect(page.getByText(/still waiting for their email from you/)).toBeVisible();

    const link = await sendHolderEmail(page, "Meera");
    // legaCrypt itself never emailed her: the email holds her piece of the code.
    expect(await inbox(request, "meera@example.com")).toEqual([]);
    await expect(page.getByText(/still waiting for their email from you/)).toBeHidden();

    // She opens it in a browser of her own, with no account.
    const hers = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const herPage = await hers.newPage();
    await herPage.goto(link);
    await expect(herPage.getByRole("heading", { name: "Hello Meera" })).toBeVisible();
    await herPage.getByRole("button", { name: "Check it works" }).click();
    await expect(herPage.getByRole("heading", { name: "Your link works" })).toBeVisible();
    await hers.close();

    await page.reload();
    await unlockIfNeeded(page);
    await expect(page.getByText("They checked their link works")).toBeVisible();
  });

  test("the same person cannot be named twice, and there are at most two Witnesses", async ({ page }) => {
    await gotoUnlocked(page, "/witnesses");
    await page.getByRole("button", { name: /Name a Witness/i }).click();
    await page.getByLabel("Their name").fill("Meera");
    await page.getByLabel("Their email address").fill("meera@example.com");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText("Email not sent yet")).toBeVisible();

    await page.getByRole("button", { name: /Add another/i }).click();
    await page.getByLabel("Their name").fill("Meera again");
    await page.getByLabel("Their email address").fill("meera@example.com");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByText(/already named that person/i)).toBeVisible();

    await page.getByLabel("Their name").fill("Rahul");
    await page.getByLabel("Their email address").fill("rahul@example.com");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    await expect(page.getByTestId("holder")).toHaveCount(2);
    await expect(page.getByText(/You have named 2 Witnesses, the most you can/)).toBeVisible();
    await expect(page.getByRole("button", { name: /Add another/i })).toBeHidden();
  });

  test("a link that has lost its piece is refused, and says why", async ({ page }) => {
    await page.goto("/handover#l=abc");
    await expect(page.getByRole("heading", { name: "This link does not open" })).toBeVisible();
    await expect(page.getByText(/Part of the link is missing/)).toBeVisible();
  });
});
