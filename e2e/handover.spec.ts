import { test, expect } from "./support/fixtures";
import { PDFDocument } from "@cantoo/pdf-lib";
import { NOMINEE_NOTE, OWNER, createNote, daysPass, gotoUnlocked, inbox, lastCode, resetServer, sendHolderEmail, signUp } from "./support/app";

test.describe("Handover", () => {
  test.beforeEach(async ({ page, request }) => {
    await resetServer(request);
    await signUp(page);
  });

  test("release follows the owner's cycle, not a hardcoded year", async ({ page, api }) => {
    // Regression: release once gated on `simulatedElapsedDays >= 365`. On a
    // six-month cycle it told a Beneficiary there was nothing to open, at
    // exactly the moment the product exists for.
    await createNote(page, NOMINEE_NOTE);

    await api.patch("/api/settings", { data: { checkInCycleDays: 183 } });
    await api.post("/api/scheduler", { data: { action: "set", setToDay: 200 } });

    // 200 days is past a 183-day cycle, so the handover is open...
    let { phaseInfo } = await (await api.get("/api/heartbeat")).json();
    expect(phaseInfo.isTriggered, "200 days should trigger a 183-day cycle").toBe(true);

    // ...and the same 200 days on a two-year cycle must stay closed.
    await api.patch("/api/settings", { data: { checkInCycleDays: 730 } });
    ({ phaseInfo } = await (await api.get("/api/heartbeat")).json());
    expect(phaseInfo.isTriggered).toBe(false);
  });

  test("a Beneficiary is told the notes come by email, with no sign-in", async ({ browser }) => {
    const theirs = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await theirs.newPage();
    await page.goto("/claim");
    await expect(page.getByText(/one email with the notes as a locked PDF/)).toBeVisible();
    await expect(page.getByRole("button", { name: /sign in/i })).toBeHidden();
    await theirs.close();
  });

  test("a Witness and a Beneficiary confirm, 21 days pass, and the Beneficiary opens the notes with the code", async ({
    page,
    browser,
    request,
  }) => {
    test.slow();
    await createNote(page, NOMINEE_NOTE);

    // The Owner names a Witness and a Beneficiary and sends each their email.
    await gotoUnlocked(page, "/witnesses");
    await page.getByRole("button", { name: /Name a Witness/i }).click();
    await page.getByLabel("Their name").fill("Priya");
    await page.getByLabel("Their email address").fill("priya@example.com");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const witnessLink = await sendHolderEmail(page, "Priya");

    await gotoUnlocked(page, "/beneficiaries");
    await page.getByRole("button", { name: /Choose a Beneficiary/i }).click();
    await page.getByLabel("Their name").fill("Anita");
    await page.getByLabel("How you know them").fill("Daughter");
    await page.getByLabel("Their email address").fill("anita@example.com");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    // The phone builds her PDF, locks it with the code and uploads it.
    await expect(page.getByText(/Their copy of your notes is ready \(1 note\)/)).toBeVisible({ timeout: 30_000 });
    const beneficiaryLink = await sendHolderEmail(page, "Anita");

    // Each confirms from their own browser, with a code we email them.
    async function confirmFrom(link: string, email: string, expectHeading: RegExp | string) {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 } });
      const p = await ctx.newPage();
      await p.goto(link);
      await p.getByRole("button", { name: /has passed away/ }).click();
      await p.getByRole("button", { name: /Email me a code/ }).click();
      await p.getByLabel("The code we emailed you").fill(await lastCode(request, email));
      await p.getByRole("button", { name: /Confirm that/ }).click();
      await expect(p.getByRole("heading", { name: expectHeading })).toBeVisible();
      const body = await p.locator("body").innerText();
      await ctx.close();
      return body;
    }
    const afterWitness = await confirmFrom(witnessLink, "priya@example.com", "Thank you. We are so sorry.");
    expect(afterWitness).toMatch(/asked a Beneficiary to confirm too/);
    const afterBoth = await confirmFrom(beneficiaryLink, "anita@example.com", "Thank you. We are so sorry.");
    expect(afterBoth).toMatch(/go to the family by email on/);

    // The Owner sees it, with a way to stop it.
    await gotoUnlocked(page, "/heartbeat");
    await expect(page.getByRole("heading", { name: /Someone has told us you have passed away/ })).toBeVisible();
    await expect(page.getByRole("button", { name: /I am here — stop it/ })).toBeVisible();
    // Not only there: they may open the app anywhere.
    await gotoUnlocked(page, "/notes");
    await expect(page.getByRole("heading", { name: /Someone has told us you have passed away/ })).toBeVisible();
    await expect(page.getByRole("link", { name: "Safety status: Please look" })).toBeVisible();
    // A stop that never arrives says so, and the button is still there.
    await page.route("**/api/handover/stop", (r) => r.abort());
    await page.getByRole("button", { name: /I am here — stop it/ }).click();
    await expect(page.getByText(/this may not have been stopped/)).toBeVisible();
    await expect(page.getByRole("button", { name: /I am here — stop it/ })).toBeEnabled();
    await page.unroute("**/api/handover/stop");

    // Nothing goes before the 21 days are up.
    await daysPass(request, 20);
    expect((await inbox(request, "anita@example.com")).filter((m) => /^handover-/.test(m.idempotencyKey))).toEqual([]);

    await daysPass(request, 1);
    const delivered = (await inbox(request, "anita@example.com")).filter((m) => /^handover-/.test(m.idempotencyKey));
    expect(delivered.map((m) => m.idempotencyKey.split(":")[0])).toEqual(["handover-pdf", "handover-code"]);
    const [pdfMail, codeMail] = delivered;
    const code = codeMail.text.match(/\b([0-9A-Z]{4}) ([0-9A-Z]{4}) ([0-9A-Z]{4}) ([0-9A-Z]{4})\b/)!.slice(1).join("");
    expect(pdfMail.text.replace(/\s/g, "")).not.toContain(code);
    expect(codeMail.attachments ?? []).toEqual([]);

    const pdf = Buffer.from(pdfMail.attachments![0].contentBase64, "base64");
    await expect(PDFDocument.load(pdf, { password: "WRONGCODE0000000" })).rejects.toThrow();
    const opened = await PDFDocument.load(pdf, { password: code });
    expect(opened.getPageCount()).toBeGreaterThan(0);

    // The Witness never receives the notes or the code.
    expect((await inbox(request, "priya@example.com")).filter((m) => /^handover-/.test(m.idempotencyKey))).toEqual([]);

    // Too late to stop. Three weeks on, the app wants the phone unlocked first.
    await gotoUnlocked(page, "/notes");
    await expect(page.getByText("Your notes have already been sent to your family.")).toBeVisible();
    await expect(page.getByRole("button", { name: /I am here — stop it/ })).toBeHidden();
  });

  test("a copy that does not reach us is said on every screen, until it has", async ({ page }) => {
    // The phone builds the PDF and the upload is refused, as on a poor connection.
    await page.route("**/api/handover/family-copy", (r) => (r.request().method() === "PUT" ? r.abort() : r.continue()));
    await createNote(page, NOMINEE_NOTE);
    await gotoUnlocked(page, "/beneficiaries");
    await page.getByRole("button", { name: /Choose a Beneficiary/i }).click();
    await page.getByLabel("Their name").fill("Anita");
    await page.getByLabel("Their email address").fill("anita@example.com");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const trouble = page.getByRole("alert").filter({ hasText: "Your family would not receive everything" });
    await expect(trouble).toContainText("The newest copy of your notes for Anita is not with us yet", { timeout: 30_000 });
    await expect(page.getByText("Their copy of your notes is not ready")).toBeVisible();
    await page.screenshot({ path: test.info().outputPath("beneficiaries.png"), fullPage: true });

    await gotoUnlocked(page, "/heartbeat");
    // Opening the app tries again by itself, fails again, and says so here too.
    await expect(trouble).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole("link", { name: "Safety status: Please look" })).toBeVisible();
    await expect(page.getByText("You are all set")).toBeHidden();
    await page.setViewportSize({ width: 360, height: 740 });
    await page.screenshot({ path: test.info().outputPath("check-in.png"), fullPage: true });

    await page.unroute("**/api/handover/family-copy");
    await trouble.getByRole("button", { name: "Try again" }).click();
    await expect(trouble).toBeHidden({ timeout: 30_000 });
    await expect(page.getByText("You are all set")).toBeVisible();
    await expect(page.getByRole("link", { name: "Safety status: All well" })).toBeVisible();
    await gotoUnlocked(page, "/beneficiaries");
    await expect(page.getByText(/Their copy of your notes is ready \(1 note\)/)).toBeVisible({ timeout: 30_000 });
  });

  test("a file too large to reach the family by email is refused in the note, in plain words", async ({ page }) => {
    await gotoUnlocked(page, `/notes/new?sub=${NOMINEE_NOTE.subcategoryId}`);
    const tooLarge = { name: "deeds.pdf", mimeType: "application/pdf", buffer: Buffer.alloc(13 * 1024 * 1024) };
    await page.locator('input[type="file"]:not([capture])').setInputFiles(tooLarge);
    await expect(page.getByText("This file is 13.0 MB. Your family receives your notes by email, and the largest file that can go is 12.0 MB. Please choose a smaller one.")).toBeVisible();
    // Where they are looking, not under the bar with Save.
    const said = await page.getByText("This file is 13.0 MB").boundingBox();
    const bar = await page.getByRole("button", { name: "Save", exact: true }).boundingBox();
    expect(said!.y + said!.height).toBeLessThan(bar!.y);
    await expect(page.getByText("deeds.pdf")).toBeHidden();
    await page.setViewportSize({ width: 360, height: 740 });
    await page.screenshot({ path: test.info().outputPath("too-large.png") });
    await page.locator('input[type="file"]:not([capture])').setInputFiles({ ...tooLarge, buffer: Buffer.alloc(1024) });
    await expect(page.getByText("deeds.pdf")).toBeVisible();
    await expect(page.getByText(/This file is/)).toBeHidden();
  });

  test("the Owner stops a release from the link in the warning email", async ({ page, browser, request }) => {
    await gotoUnlocked(page, "/witnesses");
    await page.getByRole("button", { name: /Name a Witness/i }).click();
    await page.getByLabel("Their name").fill("Priya");
    await page.getByLabel("Their email address").fill("priya@example.com");
    await page.getByRole("button", { name: "Add", exact: true }).click();
    const link = await sendHolderEmail(page, "Priya");

    const ctx = await browser.newContext();
    const p = await ctx.newPage();
    await p.goto(link);
    await p.getByRole("button", { name: /has passed away/ }).click();
    await p.getByRole("button", { name: /Email me a code/ }).click();
    await p.getByLabel("The code we emailed you").fill(await lastCode(request, "priya@example.com"));
    await p.getByRole("button", { name: /Confirm that/ }).click();
    await expect(p.getByRole("heading", { name: "Thank you. We are so sorry." })).toBeVisible();

    const warning = (await inbox(request, OWNER.email)).find((m) => m.idempotencyKey.startsWith("release-warning:"));
    const stopLink = warning?.text.match(/https?:\/\/\S+\/handover\/stop#\S+/)?.[0];
    expect(stopLink, "the warning carries a stop link").toBeTruthy();
    await p.goto(stopLink!);
    await expect(p.getByRole("heading", { name: /Stopped/ })).toBeVisible();
    await ctx.close();

    const told = (await inbox(request, "priya@example.com")).some((m) => m.idempotencyKey.startsWith("release-stopped:"));
    expect(told, "the Witness is told the Owner is well").toBe(true);
  });
});
