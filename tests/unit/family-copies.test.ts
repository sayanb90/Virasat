/**
 * Large notes on their way to the family (SCRUM-403): the app's own code,
 * the real routes, then a release. And what the Owner is told when something
 * cannot go.
 */
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { randomFillSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { PDFDocument } from "@cantoo/pdf-lib";
import * as flows from "@/lib/auth/flows";
import { authStore } from "@/lib/auth/store";
import { buildNewAccount } from "@/lib/crypto/account";
import { importVaultKey } from "@/lib/crypto/keys";
import { sentForTesting } from "@/lib/email";
import { copyWork, ensureHandover, fetchHandoverStatus, keepFamilyCopies, refreshFamilyCopies } from "@/lib/handover/familyCopy";
import { MAX_COPY_PARTS, MAX_EMAIL_PDF_BYTES, MAX_FILE_BYTES } from "@/lib/handover/limits";
import { takePart } from "@/lib/handover/copyUpload";
import { buildFamilyPdfs } from "@/lib/handover/pdf";
import { confirmDeath, copyStates, readiness, requestHolderCode, runRelease } from "@/lib/handover/release";
import { MockZeroKnowledgeDatabase, resetVaultsForTesting, vaultFor } from "@/lib/state/mockDatabase";
import { saveNote } from "@/lib/vault/notes";
import { lastCode, quietConsole, resetServer, serveApiInProcess } from "./harness";

const MB = 1024 * 1024;
const font = (n: string) => new Uint8Array(readFileSync(`public/fonts/${n}.ttf`));
const FONTS = { regular: font("NotoSans-Regular"), bold: font("NotoSans-Bold"), devanagari: font("NotoSansDevanagari-Regular") };
const OPTIONS = { fonts: async () => FONTS, country: "IN" as const };
const ME = { name: "Ramesh" };

let restore: () => void;
let key: CryptoKey;
let userId: string;
let vault: MockZeroKnowledgeDatabase;
let warn: typeof console.warn;
const realFetch = globalThis.fetch;
/** Lets a test refuse some requests, as a lost connection would. */
let refuse: (method: string, path: string, body: string) => boolean;

function noise(bytes: number): ArrayBuffer {
  const buffer = new ArrayBuffer(bytes);
  for (let o = 0; o < bytes; o += 65_536) randomFillSync(new Uint8Array(buffer, o, Math.min(65_536, bytes - o)));
  return buffer;
}
const file = (bytes: number, name = "scan.heic") => ({ buffer: noise(bytes), name, mimeType: "image/heic" });
const save = (title: string, extra: { file?: ReturnType<typeof file>; beneficiaryId?: string; id?: string } = {}) =>
  saveNote({ title, subcategoryId: "banks.accounts", body: `About ${title}`, ...extra }, key);

async function name(path: string, body: object) {
  const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return ((await res.json()) as { person: { id: string; linkId: string; name: string } }).person;
}
const nameBeneficiary = (who: string) => name("/api/beneficiaries", { name: who, email: `${who.toLowerCase()}@example.com`, relationship: "Child" });

/** Everything a Beneficiary was emailed, opened with the code they were emailed. */
async function received(email: string) {
  const mails = sentForTesting().filter((m) => m.to.email === email && m.idempotencyKey.startsWith("handover-"));
  const code = mails.find((m) => m.idempotencyKey.startsWith("handover-code:"))!.text.match(/\b(?:[0-9A-Z]{4} ){3}[0-9A-Z]{4}\b/)![0].replace(/ /g, "");
  const pdfs = mails.filter((m) => m.attachments).map((m) => Buffer.from(m.attachments![0].contentBase64, "base64"));
  const opened = await Promise.all(pdfs.map((p) => PDFDocument.load(p, { password: code })));
  return { pdfs, files: opened.flatMap((d) => d.getAttachments().map((a) => a.data.length)) };
}

async function release(w: { linkId: string }, b: { linkId: string }) {
  const secrets = await ensureHandover(key);
  const at = new Date();
  await requestHolderCode(w.linkId);
  assert.ok((await confirmDeath(w.linkId, lastCode("priya@example.com"), secrets.witnessPiece, at)).ok);
  await requestHolderCode(b.linkId);
  assert.ok((await confirmDeath(b.linkId, lastCode("anita@example.com"), secrets.beneficiaryPiece, at)).ok);
  return runRelease(userId, vault, new Date(at.getTime() + 22 * 86_400_000));
}

beforeEach(async () => {
  restore = quietConsole();
  warn = console.warn;
  console.warn = () => {};
  resetServer();
  resetVaultsForTesting();
  serveApiInProcess();
  process.env.LEGACRYPT_E2E = "1";
  sentForTesting().length = 0;
  refuse = () => false;
  const email = "ramesh@example.com";
  await flows.startSignup(email);
  const verified = flows.verifySignupCode({ email, code: lastCode(email) });
  assert.ok(verified.ok);
  const account = await buildNewAccount("Mango-River-Lamp-42");
  const done = await flows.completeSignup({ signupTicket: verified.data.signupTicket, name: "Ramesh", ...account.send });
  assert.ok(done.ok);
  const token = (done.data as unknown as { accessToken: string }).accessToken;
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (refuse(init.method ?? "GET", String(input), String(init.body ?? ""))) throw new Error("no connection");
    return inner(input, { ...init, headers });
  }) as typeof fetch;
  key = await importVaultKey(account.vaultKeyBytes);
  userId = authStore.usersByEmail.get(email)!;
  vault = vaultFor(userId);
});
afterEach(() => {
  globalThis.fetch = realFetch;
  delete process.env.LEGACRYPT_E2E;
  console.warn = warn;
  restore();
});

describe("large notes reach the family", () => {
  test("ten photos of 4 MB, all of them, in PDFs that each fit one email", async () => {
    const w = await name("/api/witnesses", { name: "Priya", email: "priya@example.com" });
    const b = await nameBeneficiary("Anita");
    for (let i = 0; i < 10; i++) await save(`Paper ${i}`, { file: file(4 * MB) });
    assert.deepEqual(copyStates(vault), [{ beneficiaryId: b.id, name: "Anita", state: "missing" }]);
    assert.ok(readiness(vault).missing.includes("copy"));
    const r = await refreshFamilyCopies(key, ME, OPTIONS);
    assert.deepEqual(r, { updated: 1, removed: 0, upToDate: true, problems: [] });
    assert.ok(!readiness(vault).missing.includes("copy"));

    const run = await release(w, b);
    assert.equal(run.delivered, 1);
    const { pdfs, files } = await received("anita@example.com");
    assert.deepEqual(files, new Array(10).fill(4 * MB));
    // As an email carries it: base64, in lines of 76 with their line breaks.
    for (const pdf of pdfs) assert.ok(Math.ceil((pdf.length * 4) / 3) * (78 / 76) < 19_500_000, `${pdf.length}`);
    assert.ok(vault.getRelease()?.deliveredAt);
  });

  test("the largest file a note may carry fits one email; one byte more is left out, and the Owner is told which", async () => {
    const w = await name("/api/witnesses", { name: "Priya", email: "priya@example.com" });
    const b = await nameBeneficiary("Anita");
    await save("Will", { file: file(MAX_FILE_BYTES) });
    const big = await save("House deeds", { file: file(MAX_FILE_BYTES + 1) });
    const r = await refreshFamilyCopies(key, ME, OPTIONS);
    assert.equal(r.upToDate, false);
    assert.equal(r.problems.length, 1);
    const [p] = r.problems;
    assert.ok(p.kind === "file" && p.person === "Anita" && p.note.title === "House deeds" && p.size === MAX_FILE_BYTES + 1);
    assert.equal(copyStates(vault)[0].state, "incomplete");
    assert.ok(readiness(vault).missing.includes("copy"));
    // Said again next time, without making the same copy again.
    const again = await refreshFamilyCopies(key, ME, OPTIONS);
    assert.deepEqual([again.updated, again.problems.length], [0, 1]);

    // If nothing is done about it, everything else still goes.
    assert.equal((await release(w, b)).delivered, 1);
    const { pdfs, files } = await received("anita@example.com");
    assert.deepEqual(files, [MAX_FILE_BYTES]);
    assert.ok(pdfs.every((pdf) => pdf.length <= MAX_EMAIL_PDF_BYTES));
    vault.deleteVaultItem(big.id);
  });

  test("too much in all: the largest file is left out and named, and putting it right is noticed", async () => {
    await nameBeneficiary("Anita");
    for (let i = 0; i < 5; i++) await save(`Paper ${i}`, { file: file(11 * MB) });
    const largest = await save("Album", { file: file(11 * MB + 5) });
    const r = await refreshFamilyCopies(key, ME, OPTIONS);
    assert.deepEqual(r.problems.map((p) => [p.kind, "note" in p && p.note.title]), [["total", "Album"]]);
    assert.equal(copyStates(vault)[0].state, "incomplete");
    await save("Album", { id: largest.id, file: file(1 * MB) });
    assert.equal((await refreshFamilyCopies(key, ME, OPTIONS)).upToDate, true);
    assert.equal(copyStates(vault)[0].state, "current");
  });

  test("a PDF that comes out larger than its files is split, or carries them as they are", async () => {
    const notes = ["one", "two"].map((title) => ({
      title, category: "Banks", body: "", updatedAt: "2026-12-01T00:00:00.000Z",
      file: { name: `${title}.bin`, mimeType: "application/octet-stream", bytes: new Uint8Array(noise(300_000)) },
    }));
    const args = { lang: "en" as const, ownerName: "R", beneficiaryName: "A", notes, code: "ABCD", fonts: FONTS };
    assert.equal((await buildFamilyPdfs({ ...args })).length, 1);
    const split = await buildFamilyPdfs({ ...args, maxEmailBytes: 450_000 });
    assert.equal(split.length, 2);
    assert.ok(split.every((pdf) => pdf.length <= 450_000));
    await assert.rejects(buildFamilyPdfs({ ...args, maxEmailBytes: 200_000 }), /too large for one email/);
    await assert.rejects(buildFamilyPdfs({ ...args, maxTotalBytes: 500_000 }), /too large to email/);
  });
});

describe("a copy that cannot be made or sent is never silent", () => {
  test("the copy before it stays until the new one has arrived whole", async () => {
    await nameBeneficiary("Anita");
    await save("One");
    await refreshFamilyCopies(key, ME, OPTIONS);
    const [before] = vault.getFamilyCopies();
    for (let i = 0; i < 3; i++) await save(`Paper ${i}`, { file: file(7 * MB) });
    refuse = (method, path, body) => method === "PUT" && path.includes("family-copy") && JSON.parse(body).part === 3;
    const r = await refreshFamilyCopies(key, ME, OPTIONS);
    assert.deepEqual(r.problems, [{ kind: "not-sent", person: "Anita" }]);
    assert.deepEqual(vault.getFamilyCopies(), [before], "two of three PDFs change nothing");
    assert.equal(copyStates(vault)[0].state, "outdated");
    refuse = () => false;
    assert.equal((await refreshFamilyCopies(key, ME, OPTIONS)).upToDate, true);
    assert.equal(vault.getFamilyCopies()[0].parts.length, 3);
  });

  test("one person's copy that fails does not keep the others from theirs", async () => {
    const anita = await nameBeneficiary("Anita");
    await nameBeneficiary("Arjun");
    await save("One");
    refuse = (method, path, body) => method === "PUT" && path.includes("family-copy") && body.includes(anita.id);
    const r = await refreshFamilyCopies(key, ME, OPTIONS);
    assert.deepEqual([r.updated, r.problems], [1, [{ kind: "not-sent", person: "Anita" }]]);
    assert.deepEqual(copyStates(vault).map((c) => c.state), ["missing", "current"]);
  });

  test("a note that does not open is named; the rest still goes", async () => {
    await nameBeneficiary("Anita");
    await save("One");
    const broken = await save("Broken");
    vault.updateVaultItem(broken.id, { ciphertextHex: "ab".repeat(40) });
    const r = await refreshFamilyCopies(key, ME, OPTIONS);
    assert.deepEqual(r.problems.map((p) => [p.kind, "note" in p && p.note.title]), [["unreadable", "Broken"]]);
    assert.equal(copyStates(vault)[0].state, "incomplete");
  });

  test("an answer that never came is a failure, not an empty list", async () => {
    await nameBeneficiary("Anita");
    await save("One");
    refuse = (_m, path) => path.includes("/api/beneficiaries");
    await assert.rejects(refreshFamilyCopies(key, ME, OPTIONS));
  });

  test("in the background: how it went is kept for the screens, and refreshes never overtake each other", async () => {
    await nameBeneficiary("Anita");
    await save("One");
    refuse = (_m, path) => path.includes("/api/vault");
    const start = copyWork.get().finished;
    await keepFamilyCopies(key, ME, OPTIONS);
    assert.deepEqual([copyWork.get().failed, copyWork.get().running, copyWork.get().vaultKey], [true, false, key]);
    refuse = () => false;
    let told = 0;
    const stop = copyWork.subscribe(() => told++);
    const first = keepFamilyCopies(key, ME, OPTIONS);
    await save("Two");
    await Promise.all([first, keepFamilyCopies(key, ME, OPTIONS), keepFamilyCopies(key, ME, OPTIONS)]);
    stop();
    assert.ok(told >= 2);
    assert.deepEqual([copyWork.get().failed, copyWork.get().problems], [false, []]);
    assert.ok(copyWork.get().finished - start <= 3, "several asked for at once are one");
    assert.equal(copyStates(vault)[0].state, "current");
    assert.equal(vault.getFamilyCopies()[0].noteIds.length, 2);
  });

  test("a new code keeps the old copies openable until the phone has made each again", async () => {
    const b = await nameBeneficiary("Anita");
    const other = await nameBeneficiary("Arjun");
    const w = await name("/api/witnesses", { name: "Priya", email: "priya@example.com" });
    await save("One");
    await refreshFamilyCopies(key, ME, OPTIONS);
    vault.deleteBeneficiary(other.id); // someone removed: the code must change
    refuse = (method, path) => method === "PUT" && path.includes("family-copy");
    await refreshFamilyCopies(key, ME, OPTIONS);
    const status = await fetchHandoverStatus();
    assert.equal(status.handover?.version, 2);
    assert.deepEqual(status.copies.map((c) => c.state), ["outdated"]);
    assert.ok(status.readiness.missing.includes("copy"));
    assert.equal((await release(w, b)).delivered, 1);
    assert.equal((await received("anita@example.com")).pdfs.length, 1, "it opens with the code she was sent");
  });
});

describe("what the server takes", () => {
  const pdf = Buffer.from("%PDF-1.7\ntrailer << /Encrypt 5 0 R >>").toString("base64");
  const args = { upload: "upload-0001", about: "x", part: 1, of: 2, pdf };
  test("parts of one copy, whole and in one piece", () => {
    assert.deepEqual(takePart("u", args), { ok: true, parts: null });
    assert.deepEqual(takePart("u", { ...args, part: 2 }), { ok: true, parts: [pdf, pdf] });
    const status = (a: Partial<typeof args>, user = "u") => {
      const r = takePart(user, { ...args, ...a });
      return r.ok ? 200 : r.status;
    };
    assert.equal(status({ part: 2 }), 409, "after a restart: from the start again");
    assert.equal(status({}), 200);
    assert.equal(status({ part: 2, about: "y" }), 409);
    assert.equal(status({ part: 2, upload: "upload-0002" }), 409);
    assert.equal(status({ part: 2 }, "someone-else"), 409);
    assert.equal(status({ of: MAX_COPY_PARTS + 1 }), 400);
    assert.equal(status({ part: 3 }), 400);
    assert.equal(status({ upload: "x" }), 400);
    assert.equal(status({ pdf: Buffer.from("%PDF-1.7 readable").toString("base64") }), 400, "not locked");
    assert.equal(status({ pdf: Buffer.alloc(MAX_EMAIL_PDF_BYTES + 1).toString("base64") }), 413);
    assert.deepEqual(takePart("u", args, 0), { ok: true, parts: null });
    assert.equal(takePart("u", { ...args, part: 2 }, 31 * 60_000).ok, false, "forgotten after half an hour");
  });
  test("and not more than a copy may be in all", () => {
    const one = Buffer.concat([Buffer.from("%PDF-1.7 /Encrypt 5 0 R "), Buffer.alloc(MAX_EMAIL_PDF_BYTES - 100)]).toString("base64");
    const results = Array.from({ length: 6 }, (_, i) => takePart("u2", { ...args, part: i + 1, of: 6, pdf: one }));
    assert.deepEqual(results.map((r) => r.ok), [true, true, true, true, true, false]);
  });
});
