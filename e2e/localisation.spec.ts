import { noteHref } from "../lib/routes";
import { test, expect } from "./support/fixtures";
import { NOMINEE_NOTE, createNote, gotoUnlocked, resetServer, signUp, unlockIfNeeded } from "./support/app";

async function chooseCountry(page: import("@playwright/test").Page, name: string) {
  await gotoUnlocked(page, "/settings");
  await page.getByRole("button", { name: /^Country/ }).click();
  await page.getByRole("button", { name, exact: true }).click();
  await expect(page.getByRole("button", { name, exact: true })).toHaveAttribute(
    "aria-pressed",
    "true"
  );
}

test.describe("Country and vocabulary", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("India and International label the same category differently", async ({ page }) => {
    await gotoUnlocked(page, "/notes");
    await page.getByRole("button", { name: NOMINEE_NOTE.groupPattern }).click();
    await expect(
      page.getByRole("link", { name: "Provident Funds & Pensions", exact: true })
    ).toBeVisible();
    await expect(page.getByText(/EPF \(and your UAN\), PPF, NPS/)).toBeVisible();

    await chooseCountry(page, "International");

    await gotoUnlocked(page, "/notes");
    await page.getByRole("button", { name: NOMINEE_NOTE.groupPattern }).click();
    await expect(
      page.getByRole("link", { name: "Pensions & Retirement", exact: true })
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Provident Funds & Pensions", exact: true })
    ).toBeHidden();
  });

  test("India-only categories disappear under International", async ({ page }) => {
    await gotoUnlocked(page, "/notes");
    await page.getByRole("button", { name: NOMINEE_NOTE.groupPattern }).click();
    await expect(page.getByRole("link", { name: "Nominee Details", exact: true })).toBeVisible();

    await chooseCountry(page, "International");

    await gotoUnlocked(page, "/notes");
    await page.getByRole("button", { name: NOMINEE_NOTE.groupPattern }).click();
    await expect(page.getByRole("link", { name: "Nominee Details", exact: true })).toBeHidden();
  });

  test("switching country never orphans a note filed under a market-specific category", async ({
    page,
  }) => {
    // The whole point of persisting ids rather than labels. A note filed under
    // the India-only banks.nominees must still describe itself after the
    // switch, not read as "Uncategorised".
    const noteId = await createNote(page, NOMINEE_NOTE);

    await chooseCountry(page, "International");

    await gotoUnlocked(page, noteHref(NOMINEE_NOTE.subcategoryId, noteId));
    await expect(page.getByRole("heading", { name: NOMINEE_NOTE.title })).toBeVisible();
    await expect(page.getByText(/Nominee is Meera/)).toBeVisible();
    await expect(page.locator("body")).not.toContainText("Uncategorised");
  });

  test("a section that holds a note stays in the menu, and still takes notes", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await createNote(page, NOMINEE_NOTE);
    await chooseCountry(page, "United Kingdom");

    await gotoUnlocked(page, "/notes");
    await page.getByRole("button", { name: NOMINEE_NOTE.groupPattern }).click();
    await expect(page.getByRole("link", { name: "State, Workplace & Private Pensions", exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "Bank Locker", exact: true })).toBeHidden();
    await page.getByRole("link", { name: "Nominee Details", exact: true }).click();
    await expect(page.getByText(NOMINEE_NOTE.title)).toBeVisible();
    await page.getByRole("link", { name: /Add a note under Nominee Details/ }).click();
    await expect(page.getByRole("heading", { name: "New note" })).toBeVisible();
  });

  test("each country puts what its families look for first", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    const firstUnderFamily = async () => {
      await gotoUnlocked(page, "/notes");
      await page.getByRole("button", { name: /family & paperwork/i }).click();
      return page.locator("#group-family a:not([aria-label])").first().innerText();
    };
    await chooseCountry(page, "France");
    expect(await firstUnderFamily()).toBe("Family Record Book (Livret de famille)");
    await chooseCountry(page, "United States");
    expect(await firstUnderFamily()).toBe("Will & Trusts");
    const width = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(width, "nothing sticks out at 360 px").toBeLessThanOrEqual(360);
  });

  test("the country belongs to the account, not to this browser", async ({ page, api }) => {
    await chooseCountry(page, "Italy");
    expect((await (await api.get("/api/auth/session")).json()).user.country).toBe("IT");
    await page.evaluate(() => window.localStorage.removeItem("legacrypt.country"));
    await gotoUnlocked(page, "/settings");
    await expect(page.getByRole("button", { name: /^Country/ })).toContainText("Italy");
  });

  test("a country that could not be saved says so, and notes that could not be loaded are not called empty", async ({ page }) => {
    await createNote(page, NOMINEE_NOTE);
    await page.route("**/api/settings", (r) => (r.request().method() === "PATCH" ? r.abort() : r.continue()));
    await gotoUnlocked(page, "/settings");
    await page.getByRole("button", { name: /^Country/ }).click();
    await page.getByRole("button", { name: "Spain", exact: true }).click();
    await expect(page.getByText(/We could not save that/)).toBeVisible();
    await expect(page.getByRole("button", { name: "India", exact: true })).toHaveAttribute("aria-pressed", "true");

    await page.route("**/api/vault", (r) => r.abort());
    await gotoUnlocked(page, "/notes/category?sub=banks.nominees");
    await expect(page.getByText(/We could not load your notes/)).toBeVisible();
    await page.unroute("**/api/vault");
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(page.getByText(NOMINEE_NOTE.title)).toBeVisible();
  });

  test("the choice survives a reload", async ({ page }) => {
    await chooseCountry(page, "International");

    await page.reload();
    await unlockIfNeeded(page);
    await page.getByRole("button", { name: /^Country/ }).click();
    await expect(page.getByRole("button", { name: "International", exact: true })).toHaveAttribute(
      "aria-pressed",
      "true"
    );
  });
});

test.describe("The first country shown", () => {
  test.use({ locale: "en-GB" });

  test("is the phone's own, and can be changed before signing up", async ({ page }) => {
    await page.goto("/welcome");
    await expect(page.getByLabel("Country of residence")).toHaveValue("GB");
    await page.getByLabel("Country of residence").selectOption({ label: "Australia" });
    await page.reload();
    await expect(page.getByLabel("Country of residence")).toHaveValue("AU");
  });
});
