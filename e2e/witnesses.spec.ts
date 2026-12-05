import { inviteAcceptPath } from "../lib/routes";
import { test, expect } from "./support/fixtures";
import { gotoUnlocked, resetServer, signUp, unlockIfNeeded } from "./support/app";

test.describe("Witnesses", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("an invitation can be sent, accepted by the witness, and shows as accepted", async ({
    page,
    browser,
    api,
  }) => {
    await gotoUnlocked(page, "/witnesses");
    await expect(page.getByText("You have not invited anyone yet")).toBeVisible();

    await page.getByRole("button", { name: /Invite someone/i }).click();
    await page.getByLabel("Their name").fill("Meera");
    await page.getByLabel("Their email address").fill("meera@example.com");
    await page.getByRole("button", { name: "Create invitation" }).click();

    await expect(page.getByText("Waiting for them to accept")).toBeVisible();
    await expect(page.getByText(/Nobody has accepted yet/)).toBeVisible();

    // The witness opens their link in a browser of their own — they are not a
    // Virasat user and share none of this session's state.
    const { witnesses } = await (await api.get("/api/witnesses")).json();
    const witnessContext = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const witnessPage = await witnessContext.newPage();
    await witnessPage.goto(inviteAcceptPath(witnesses[0].inviteToken));
    await witnessPage.getByRole("button", { name: /Yes, I will help/i }).click();
    await expect(witnessPage.getByRole("heading", { name: "Thank you" })).toBeVisible();
    await witnessContext.close();

    await page.reload();
    await unlockIfNeeded(page);
    await expect(page.getByText("Accepted", { exact: true })).toBeVisible();
    await expect(page.getByText(/Nobody has accepted yet/)).toBeHidden();
  });

  test("the same person cannot be invited twice", async ({ page }) => {
    await gotoUnlocked(page, "/witnesses");
    await page.getByRole("button", { name: /Invite someone/i }).click();
    await page.getByLabel("Their email address").fill("meera@example.com");
    await page.getByRole("button", { name: "Create invitation" }).click();
    await expect(page.getByText("Waiting for them to accept")).toBeVisible();

    await page.getByRole("button", { name: /Add more/i }).click();
    await page.getByLabel("Their email address").fill("meera@example.com");
    await page.getByRole("button", { name: "Create invitation" }).click();

    await expect(page.getByText(/already invited that person/i)).toBeVisible();
  });

  test("an invalid invite link is refused rather than silently accepted", async ({ page }) => {
    await page.goto(inviteAcceptPath("not-a-real-token"));
    await page.getByRole("button", { name: /Yes, I will help/i }).click();

    await expect(page.getByText(/not valid, or it has been withdrawn/i)).toBeVisible();
    await expect(page.getByRole("heading", { name: "Thank you" })).toBeHidden();
  });

  test("the whole feature can be turned off and back on", async ({ page }) => {
    await gotoUnlocked(page, "/witnesses");

    await page.getByRole("button", { name: /Turn off Witnesses/i }).click();
    await expect(page.getByText(/Witnesses are turned off/)).toBeVisible();

    await page.getByRole("button", { name: /Turn Witnesses back on/i }).click();
    await expect(page.getByText(/If you would rather not use Witnesses/)).toBeVisible();
  });
});
