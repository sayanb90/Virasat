import { After, Given, Then, When } from "@cucumber/cucumber";
import assert from "assert";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { PDFDocument } from "@cantoo/pdf-lib";
import { authStore } from "../../lib/auth/store";
import { advanceClockForTesting, now, resetClockForTesting } from "../../lib/auth/clock";
import { generateVaultKeyBytes, importVaultKey } from "../../lib/crypto/keys";
import { listOutbox, resetOutbox } from "../../lib/email/outbox";
import { resetContacts } from "../../lib/contact/log";
import { applyDeliveryReports } from "../../lib/contact/reports";
import type { DeliveryResult } from "../../lib/email/types";
import { confirmDeath, readiness, replaceHandover, requestHolderCode, stopByToken, stopForOwner, WARNING_DAYS } from "../../lib/handover/release";
import { MAX_EMAIL_PDF_BYTES } from "../../lib/handover/limits";
import { buildFamilyPdfs } from "../../lib/handover/pdf";
import { makeHandover, type HandoverSecrets } from "../../lib/handover/setup";
import { deriveHandoverCode, newPiece } from "../../lib/handover/code";
import * as consoleDriver from "../../lib/email/drivers/console";
import { setPushDriverForTesting } from "../../lib/push";
import { runCheckInJob } from "../../lib/jobs/daily";
import { newLinkId, resetVaultsForTesting, vaultFor, type MockZeroKnowledgeDatabase } from "../../lib/state/mockDatabase";

const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

const DAY = 86_400_000;
let ownerId = "";
let ownerEmail = "";
let vault: MockZeroKnowledgeDatabase;
let secrets: HandoverSecrets;
let oldBeneficiaryPiece = "";

const sent = (email: string) =>
  listOutbox()
    .filter((e) => e.to === email && e.status === "sent")
    .map((e) => e.idempotencyKey)
    .reverse();

async function quietly<T>(fn: () => Promise<T>): Promise<T> {
  const { info, log, warn } = console;
  console.info = () => {};
  console.log = () => {};
  console.warn = () => {};
  try {
    return await fn();
  } finally {
    console.info = info;
    console.log = log;
    console.warn = warn;
  }
}

async function newCode(replaces?: HandoverSecrets): Promise<void> {
  const { upload, secrets: s } = await makeHandover(await importVaultKey(generateVaultKeyBytes()), replaces);
  // As PUT /api/handover does.
  const { version } = await quietly(() => replaceHandover(ownerId, vault, upload));
  secrets = { ...s, version };
}

function holder(role: "witness" | "beneficiary", name: string) {
  const list = role === "witness" ? vault.getWitnesses() : vault.getBeneficiaries();
  const found = list.find((p) => p.name === name);
  assert.ok(found, `No ${role} called ${name}.`);
  return found;
}

/** Names someone and records that the Owner sent their email, as the screens do. */
function name(role: "witness" | "beneficiary", who: string) {
  const person = { id: `${role}-${who}`, name: who, email: `${who}@example.com`, linkId: newLinkId(), createdAt: now().toISOString() };
  if (role === "witness") vault.addWitness(person);
  else vault.addBeneficiary({ ...person, relationship: "Family" });
  vault.markHolder(person.id, "sentAt");
}

Given(
  "an Owner {string} with Witnesses {string} and Beneficiaries {string}",
  async function (email: string, witnesses: string, beneficiaries: string) {
    authStore.resetForTesting();
    authStore.captureCodesForTesting = true;
    resetVaultsForTesting();
    resetOutbox();
    resetContacts();
    resetClockForTesting();
    process.env.EMAIL_DRIVER = "console";
    ownerEmail = email;
    ownerId = `owner-${email}`;
    authStore.users.set(ownerId, { id: ownerId, name: "Ramesh", email } as never);
    authStore.usersByEmail.set(email, ownerId);
    vault = vaultFor(ownerId);
    vault.checkIn();
    await newCode();
    const split = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
    for (const w of split(witnesses)) name("witness", w);
    for (const b of split(beneficiaries)) name("beneficiary", b);
  }
);

/** The PDFs themselves are built and opened in the unit tests; here only their delivery matters. */
function copyFor(b: { id: string; name: string }) {
  vault.setFamilyCopy({
    beneficiaryId: b.id,
    handoverVersion: secrets.version,
    parts: [Buffer.from(`%PDF-1.7 /Encrypt for ${b.name}`).toString("base64")],
    noteIds: ["n1"],
    notesUpdatedAt: vault.getVaultItem("n1")?.updatedAt ?? now().toISOString(),
    uploadedAt: now().toISOString(),
  });
}

Given("each Beneficiary has a family copy locked with the Owner's code", function () {
  for (const b of vault.getBeneficiaries()) copyFor(b);
});

Given("the Owner has a note for everyone", function () {
  const at = new Date(now().getTime() - DAY).toISOString();
  vault.addVaultItem({
    id: "n1", subcategoryId: "banks.accounts", mimeType: "text/plain", ciphertextHex: "ab", ivHex: "cd",
    titleCiphertextHex: "ab", titleIvHex: "cd", createdAt: at, updatedAt: at, assignedBeneficiaryIds: [],
  });
  for (const b of vault.getBeneficiaries()) copyFor(b);
});

Given("{string} has no family copy", function (who: string) {
  vault.deleteFamilyCopy(holder("beneficiary", who).id);
});

Given("the Owner's phone made a new code but not yet the new copies", async function () {
  await newCode(secrets);
});

When("the Owner's phone makes the copy for {string}", function (who: string) {
  copyFor(holder("beneficiary", who));
});

Given("everyone has been sent their email", function () {
  for (const p of [...vault.getWitnesses(), ...vault.getBeneficiaries()]) vault.markHolder(p.id, "sentAt");
});

When("the Owner changes the note", function () {
  vault.updateVaultItem("n1", { ciphertextHex: "ef" });
});

Then("the Owner should be told a copy is missing", function () {
  assert.deepEqual(readiness(vault), { ready: false, missing: ["copy"] });
});

let carried: Array<{ pdf: Buffer }> = [];
Given("{string} has notes with {int} photos of {int} MB each", { timeout: 60_000 }, async function (who: string, count: number, mb: number) {
  const font = (n: string) => readFileSync(`public/fonts/${n}.ttf`);
  const photo = randomBytes(mb * 1024 * 1024);
  const pdfs = await buildFamilyPdfs({
    lang: "en",
    ownerName: "Ramesh",
    beneficiaryName: who,
    code: secrets.code,
    fonts: { regular: font("NotoSans-Regular"), bold: font("NotoSans-Bold"), devanagari: font("NotoSansDevanagari-Regular") },
    notes: Array.from({ length: count }, (_, i) => ({
      title: `Photo ${i + 1}`, category: "Banks", body: "", updatedAt: now().toISOString(),
      file: { name: "photo.heic", mimeType: "image/heic", bytes: photo },
    })),
  });
  const { id } = holder("beneficiary", who);
  vault.setFamilyCopy({ ...vault.getFamilyCopy(id)!, parts: pdfs.map((p) => Buffer.from(p).toString("base64")) });
  // What a mail server would be handed.
  carried = pdfs.map((p) => ({ pdf: Buffer.from(p) }));
});

Then("{string} should have received {int} photos in PDFs that fit an email, and one code", { timeout: 60_000 }, async function (email: string, count: number) {
  const kinds = sent(email).map((k) => k.split(":")[0]).filter((k) => k.startsWith("handover-"));
  assert.deepEqual(kinds, [...carried.map(() => "handover-pdf"), "handover-code"]);
  assert.ok(carried.length > 1 && carried.every(({ pdf }) => pdf.length <= MAX_EMAIL_PDF_BYTES));
  const opened = await Promise.all(carried.map(({ pdf }) => PDFDocument.load(pdf, { password: secrets.code })));
  assert.equal(opened.flatMap((d) => d.getAttachments()).length, count);
});

/** Email to the Owner is refused while this holds a way back. */
let mendEmail: (() => void) | null = null;

Given("the server only prints its phone alerts and its email to the Owner is refused", function () {
  setPushDriverForTesting(null);
  authStore.devices.set("phone-1", { id: "phone-1", userId: ownerId } as never);
  authStore.pushTokens.set("phone-1", { token: "t".repeat(32), platform: "android", updatedAt: "" });
  // An address that nothing can be sent to; the driver answers as a provider would.
  const real = consoleDriver.createConsoleDriver;
  const patched = consoleDriver as { createConsoleDriver: typeof real };
  patched.createConsoleDriver = (env) => {
    const driver = real(env);
    return { ...driver, send: (m, from) => (m.to.email === ownerEmail ? Promise.resolve({ ok: false, error: "refused" }) : driver.send(m, from)) };
  };
  mendEmail = () => {
    patched.createConsoleDriver = real;
    mendEmail = null;
  };
});

When("email to the Owner works again", function () {
  mendEmail?.();
});

const pieceKey = process.env.HANDOVER_PIECE_KEY;
When("the server loses the key that protects the pieces", function () {
  process.env.HANDOVER_PIECE_KEY = "c3".repeat(32);
});

After(() => {
  mendEmail?.();
  if (pieceKey === undefined) delete process.env.HANDOVER_PIECE_KEY;
  else process.env.HANDOVER_PIECE_KEY = pieceKey;
});

Then("{string} should have been asked to confirm again", function (email: string) {
  assert.equal(sent(email).filter((k) => k.startsWith("confirm-again:")).length, 1);
});

Then("legaCrypt should hold no Witness or Beneficiary piece that can be read", function () {
  const stored = JSON.stringify(vault.toSnapshot());
  assert.ok(vault.getRelease()?.witness && vault.getRelease()?.beneficiary, "a release is under way");
  for (const secret of [secrets.witnessPiece, secrets.beneficiaryPiece, secrets.code]) assert.ok(!stored.includes(secret));
});

Then("the code should not be made from anything stored", async function () {
  // Every value that has the shape of a piece, in every order.
  const values = [...new Set(JSON.stringify(vault.toSnapshot()).match(/\b[0-9a-f]{32}\b/g) ?? [])];
  for (const a of values) for (const b of values) for (const c of values) assert.notEqual(await deriveHandoverCode(a, b, c), secrets.code);
});

Then("the 21 days should not have started", function () {
  assert.ok(vault.getRelease());
  assert.equal(vault.getRelease()?.ownerWarnedAt, undefined);
});

Then("{string} should have been told their copy is not here yet", function (email: string) {
  assert.equal(sent(email).filter((k) => k.startsWith("no-copy-yet:")).length, 1);
});

Then("the release should still be open, with every piece kept", function () {
  const release = vault.getRelease();
  assert.ok(release?.witness?.piece && release.beneficiary?.piece && vault.getHandover()?.serverPiece);
  assert.equal(release.deliveredAt, undefined);
});

async function confirmAs(role: "witness" | "beneficiary", who: string, piece: string, wrongCode = false) {
  const person = holder(role, who);
  await quietly(() => requestHolderCode(person.linkId));
  const code = authStore.lastCodesForTesting.get(person.email)!;
  const wrong = code === "000000" ? "111111" : "000000";
  return quietly(() => confirmDeath(person.linkId, wrongCode ? wrong : code, piece));
}

When("Witness {string} confirms the Owner has died", async function (who: string) {
  const out = await confirmAs("witness", who, secrets.witnessPiece);
  assert.ok(out.ok, out.ok ? "" : out.error);
});

When("Beneficiary {string} confirms the Owner has died", async function (who: string) {
  const out = await confirmAs("beneficiary", who, secrets.beneficiaryPiece);
  assert.ok(out.ok, out.ok ? "" : out.error);
});

When(/^(\d+) days? goe?s? by with the check-in job running daily$/, async function (days: string) {
  for (let d = 0; d < Number(days); d++) {
    advanceClockForTesting(DAY);
    // The Owner is "away": no check-in. The job is the only thing running.
    await quietly(() => runCheckInJob());
  }
});

When("the Owner checks in", async function () {
  vault.checkIn();
  await quietly(() => stopForOwner(ownerId, vault, "releaseStoppedByCheckIn"));
});

When('the Owner taps "I am here" in the warning', async function () {
  const release = vault.getRelease();
  assert.ok(release, "There was nothing to stop.");
  const out = await quietly(() => stopByToken(release.stopToken));
  assert.ok(out.ok);
});

When("the Owner makes a new code", async function () {
  await newCode();
});

When("Witness {string} tries to confirm with a wrong emailed code", async function (who: string) {
  assert.equal((await confirmAs("witness", who, secrets.witnessPiece, true)).ok, false);
});

When("Witness {string} tries to confirm with the Beneficiaries' piece", async function (who: string) {
  assert.equal((await confirmAs("witness", who, secrets.beneficiaryPiece)).ok, false);
});

When("Beneficiary {string} tries to confirm with a piece from an old email", async function (who: string) {
  oldBeneficiaryPiece = secrets.beneficiaryPiece;
  await newCode();
  assert.equal((await confirmAs("beneficiary", who, oldBeneficiaryPiece)).ok, false);
  assert.equal((await confirmAs("beneficiary", who, newPiece())).ok, false);
});

When("the Owner names Witness {string} and sends them their email", function (who: string) {
  name("witness", who);
});

When("the Owner removes Witness {string}", async function (who: string) {
  vault.deleteWitness(holder("witness", who).id);
});

/** As the webhook does with the provider's report (tests/unit/email-bounces.test.ts goes through the route). */
function providerReports(messageId: string, result: DeliveryResult) {
  applyDeliveryReports([{ id: `${messageId}:${result}`, messageId, email: ownerEmail, result, at: now() }]);
}

When(/^the provider reports that our last email to the Owner (bounced|arrived)$/, function (what: string) {
  const last = listOutbox().find((e) => e.to === ownerEmail && e.status === "sent");
  assert.ok(last?.providerId, "nothing was sent to the Owner");
  providerReports(last.providerId, what === "bounced" ? "hard_bounce" : "delivered");
});

Given("our emails to the Owner bounce", function () {
  providerReports("an-earlier-email", "hard_bounce");
});

Then("the release should be on hold", function () {
  const release = vault.getRelease();
  assert.ok(release?.coolingOffEndsAt && !release.ownerWarnedAt && !release.deliveredAt);
});

Then("{string} should have been told we cannot reach the Owner", function (email: string) {
  const entry = listOutbox().find((e) => e.to === email && e.idempotencyKey.startsWith("check-on-owner:"));
  assert.equal(entry?.subject, "We cannot reach Ramesh");
});

Then("no release should have started", function () {
  assert.equal(vault.getRelease(), null);
});

Then("nobody should have received the Owner's notes", function () {
  const delivered = listOutbox().filter((e) => /^handover-(pdf|code):/.test(e.idempotencyKey));
  assert.deepEqual(delivered.map((e) => e.to), []);
});

Then("legaCrypt should hold no Witness or Beneficiary piece", function () {
  const stored = JSON.stringify(vault.toSnapshot());
  assert.ok(!stored.includes(secrets.witnessPiece), "the Witness piece is still stored");
  assert.ok(!stored.includes(secrets.beneficiaryPiece), "the Beneficiary piece is still stored");
});

Then("legaCrypt should hold no Witness or Beneficiary piece, nor its own", function () {
  const stored = JSON.stringify(vault.toSnapshot());
  assert.ok(!stored.includes(secrets.witnessPiece));
  assert.ok(!stored.includes(secrets.beneficiaryPiece));
  assert.equal(vault.getHandover()?.serverPiece, "");
});

Then("{string} should have been asked to confirm too", function (email: string) {
  assert.ok(sent(email).some((k) => k.startsWith("confirm-other-side:")), `${email} was not asked`);
});

Then("{string} should not have been asked to confirm", function (email: string) {
  assert.ok(!sent(email).some((k) => k.startsWith("confirm-other-side:")), `${email} was asked`);
});

Then("the Owner should have been warned {int} time(s)", function (n: number) {
  assert.equal(sent(ownerEmail).filter((k) => k.startsWith("release-warning:")).length, n);
});

Then("the Owner should have been warned on days 0, 7, 14, 18 and 20 of the wait", function () {
  const steps = sent(ownerEmail)
    .filter((k) => k.startsWith("release-warning:"))
    .map((k) => k.split(":").pop());
  assert.deepEqual(steps, ["first", ...WARNING_DAYS.map((d) => `cool-${d}`)]);
});

Then("{string} should have received the notes and then, separately, the code", function (email: string) {
  const kinds = sent(email)
    .filter((k) => /^handover-(pdf|code):/.test(k))
    .map((k) => k.split(":")[0]);
  assert.deepEqual(kinds, ["handover-pdf", "handover-code"]);
});

Then("{string} should not have received the notes or the code", function (email: string) {
  assert.deepEqual(sent(email).filter((k) => /^handover-/.test(k)), []);
});

Then("{string} should have been told the Owner is well", function (email: string) {
  assert.ok(sent(email).some((k) => k.startsWith("release-stopped:")), `${email} was not told`);
});

Then("the Owner should be told a Witness is missing", function () {
  assert.ok(readiness(vault).missing.includes("witness"));
});

Then("the Owner should be told nothing is missing", function () {
  assert.deepEqual(readiness(vault), { ready: true, missing: [] });
});
