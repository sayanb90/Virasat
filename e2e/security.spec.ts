import { test, expect } from "./support/fixtures";
import { categoryHref } from "../lib/routes";
import {
  API_ORIGIN,
  FIRST_GROUP_LABEL,
  NOMINEE_NOTE,
  createNote,
  gotoUnlocked,
  resetServer,
  signInApi,
  signUp,
  type Owner,
} from "./support/app";

const SECRET_BODY = "Nominee is Meera. Signed form DA-1 kept in the almirah.";

const INTRUDER: Owner = {
  name: "Someone Else",
  email: "someone.else@legacrypt.test",
  password: "Different-Pass-Words-9",
  pin: "739104",
};

test.describe("Account boundary", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("another account cannot see or read this account's notes", async ({ page, browser }) => {
    await createNote(page, NOMINEE_NOTE);

    // A different person, a different phone, their own account.
    const intruder = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const theirPage = await intruder.newPage();
    await signUp(theirPage, INTRUDER);

    await theirPage.getByRole("button", { name: NOMINEE_NOTE.groupPattern }).click();
    await theirPage.getByRole("link", { name: NOMINEE_NOTE.subcategoryLabel, exact: true }).click();
    await expect(theirPage.locator("body")).not.toContainText(NOMINEE_NOTE.title);
    await expect(theirPage.locator("body")).not.toContainText("almirah");

    // And not through the API either: their vault is their own.
    const theirApi = await signInApi(API_ORIGIN, INTRUDER);
    const { items } = await (await theirApi.get("/api/vault")).json();
    expect(items).toHaveLength(0);
    await theirApi.dispose();
    await intruder.close();
  });

  test("the right owner still reads it back", async ({ page }) => {
    // Guards the inverse: the test above must fail for the right reason.
    await createNote(page, NOMINEE_NOTE);
    await expect(page.getByText(SECRET_BODY)).toBeVisible();
  });

  test("locking clears the session so Face ID is needed again", async ({ page }) => {
    await createNote(page, NOMINEE_NOTE);

    await page.goto("/settings");
    await page.getByRole("button", { name: "Use Face ID" }).click();
    await page.getByRole("button", { name: /^Your encryption key/ }).click();
    await page.getByRole("button", { name: /Lock legaCrypt now/i }).click();

    await page.goto("/notes");
    await expect(page.getByRole("heading", { name: /Welcome back/i })).toBeVisible();
    await expect(page.getByText(FIRST_GROUP_LABEL)).toBeHidden();
  });

  test("the server never receives the password or the vault key", async ({ page }) => {
    const sent: string[] = [];
    page.on("request", (req) => {
      if (req.url().includes("/api/")) sent.push(req.postData() ?? "");
    });
    await createNote(page, NOMINEE_NOTE);
    await page.goto("/settings");
    await page.getByRole("button", { name: "Use Face ID" }).click();
    await page.getByRole("button", { name: /^Your encryption key/ }).click();
    await page.getByRole("button", { name: "Show my key" }).click();
    const keyHex = (await page.locator("p.font-mono").first().innerText()).trim();
    expect(keyHex).toMatch(/^[0-9a-f]{64}$/);

    const all = sent.join("\n");
    expect(all).not.toContain(keyHex);
    expect(all).not.toContain("almirah");
  });

  // Titles are encrypted on the phone with the vault key, like bodies: the
  // server only ever stores ciphertext for them (SCRUM-39).
  test("the server cannot read note titles either", async ({ page, api }) => {
    await createNote(page, NOMINEE_NOTE);
    const { items } = await (await api.get("/api/vault")).json();
    expect(items).toHaveLength(1);
    expect(JSON.stringify(items)).not.toContain(NOMINEE_NOTE.title);
    expect(items[0].title).toBeUndefined();
    expect(items[0].titleCiphertextHex).toMatch(/^[0-9a-f]+$/);

    // And the list, decrypted on the phone, still shows it.
    await gotoUnlocked(page, categoryHref(NOMINEE_NOTE.subcategoryId));
    await expect(page.getByRole("link", { name: new RegExp(NOMINEE_NOTE.title) })).toBeVisible();
  });

  test("the server refuses a plaintext title", async ({ api }) => {
    const res = await api.post("/api/vault", {
      data: {
        title: "HDFC locker",
        subcategoryId: "banks.accounts",
        ciphertextHex: "ab",
        ivHex: "cd",
        titleCiphertextHex: "ef",
        titleIvHex: "01",
      },
    });
    expect(res.status()).toBe(400);
    expect(JSON.stringify((await (await api.get("/api/vault")).json()).items)).not.toContain("HDFC locker");
  });
});
