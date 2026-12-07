import { test, expect } from "./support/fixtures";
import { readFileSync } from "node:fs";
import { categoryHref } from "../lib/routes";
import {
  NOMINEE_NOTE,
  createNote,
  gotoUnlocked,
  navigateViaMenu,
  resetServer,
  signUp,
} from "./support/app";

test.describe("Backup", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("a backup downloads, contains no plaintext, and restores so notes decrypt", async ({
    page,
    api,
  }) => {
    await createNote(page, NOMINEE_NOTE);

    await gotoUnlocked(page, "/notes");
    await navigateViaMenu(page, "Backup", /\/backup$/);

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: /Make a new backup/i }).click();
    const download = await downloadPromise;
    const file = await download.path();
    expect(file).toBeTruthy();

    const backup = JSON.parse(readFileSync(file as string, "utf8"));
    expect(backup.format).toBe("legacrypt-backup");
    expect(backup.notes).toHaveLength(1);

    // The whole point: a file safe to leave on someone else's cloud.
    const raw = JSON.stringify(backup);
    expect(raw).not.toContain("Meera");
    expect(raw).not.toContain("almirah");
    expect(raw).not.toContain(NOMINEE_NOTE.title);
    expect(backup.version).toBe(2);
    expect(backup.notes[0].titleCiphertextHex.length).toBeGreaterThan(0);
    expect(backup.notes[0].ciphertextHex.length).toBeGreaterThan(0);
    expect(backup.notes[0].ivHex.length).toBeGreaterThan(0);

    await expect(page.getByText(/Saved 1 note to legacrypt-backup-/)).toBeVisible();

    // Lose everything, then restore from the file.
    const { items } = await (await api.get("/api/vault")).json();
    for (const item of items) {
      await api.delete(`/api/vault?id=${encodeURIComponent(item.id)}`);
    }
    expect((await (await api.get("/api/vault")).json()).items).toHaveLength(0);

    await page.setInputFiles('input[type="file"]', file as string);
    await expect(page.getByText(/Restored 1 of 1/)).toBeVisible();

    // The decisive check: restored ciphertext still opens with the same vault key.
    await gotoUnlocked(page, categoryHref(NOMINEE_NOTE.subcategoryId));
    await page.getByRole("link", { name: new RegExp(NOMINEE_NOTE.title) }).click();
    await expect(page.getByText(/Nominee is Meera/)).toBeVisible();
  });

  test("a backup made before titles were encrypted restores with its titles sealed on the phone", async ({
    page,
    api,
  }) => {
    await createNote(page, NOMINEE_NOTE);
    const { items } = await (await api.get("/api/vault")).json();

    // A version 1 file, as older apps wrote it: the title in plaintext.
    const legacy = {
      format: "legacrypt-backup",
      version: 1,
      createdAt: new Date().toISOString(),
      noteCount: 1,
      notes: items.map((item: Record<string, unknown>) => {
        const old: Record<string, unknown> = { ...item, title: NOMINEE_NOTE.title };
        delete old.titleCiphertextHex;
        delete old.titleIvHex;
        return old;
      }),
    };
    for (const item of items) await api.delete(`/api/vault?id=${encodeURIComponent(item.id)}`);

    await gotoUnlocked(page, "/notes");
    await navigateViaMenu(page, "Backup", /\/backup$/);
    await page.setInputFiles('input[type="file"]', {
      name: "legacrypt-backup-old.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify(legacy)),
    });
    await expect(page.getByText(/Restored 1 of 1/)).toBeVisible();

    // The server never received the plaintext title.
    const after = await (await api.get("/api/vault")).json();
    expect(JSON.stringify(after.items)).not.toContain(NOMINEE_NOTE.title);
    expect(after.items).toHaveLength(1);

    // And the Owner still sees and opens it.
    await gotoUnlocked(page, categoryHref(NOMINEE_NOTE.subcategoryId));
    await page.getByRole("link", { name: new RegExp(NOMINEE_NOTE.title) }).click();
    await expect(page.getByText(/Nominee is Meera/)).toBeVisible();
  });

  test("a file that is not a legaCrypt backup is refused", async ({ page }) => {
    await gotoUnlocked(page, "/notes");
    await navigateViaMenu(page, "Backup", /\/backup$/);

    await page.setInputFiles('input[type="file"]', {
      name: "holiday-photos.json",
      mimeType: "application/json",
      buffer: Buffer.from(JSON.stringify({ hello: "world" })),
    });

    await expect(page.getByText(/not a legaCrypt backup/i)).toBeVisible();
  });
});
