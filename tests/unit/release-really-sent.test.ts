/**
 * A release is over only when every Beneficiary really has what there is for
 * them (SCRUM-403): nothing is called sent that was not, a missing copy keeps
 * the release open, and nobody gets anything twice.
 */

// The app's crypto helpers reach for window.crypto; the server has none.
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";
import { authStore } from "@/lib/auth/store";
import { generateVaultKeyBytes, importVaultKey } from "@/lib/crypto/keys";
import { sentForTesting } from "@/lib/email";
import type { EmailMessage } from "@/lib/email/types";
import { buildFamilyPdfs, type PdfFonts } from "@/lib/handover/pdf";
import { LATE_COPY_WAIT_DAYS, NEWER_COPY_DAYS } from "@/lib/handover/limits";
import { confirmDeath, holderView, requestHolderCode, runRelease, stopByToken } from "@/lib/handover/release";
import { codesByVersion, makeHandover, type HandoverSecrets } from "@/lib/handover/setup";
import { newLinkId, resetVaultsForTesting, vaultFor, MockZeroKnowledgeDatabase } from "@/lib/state/mockDatabase";
import { lastCode, quietConsole, resetServer } from "./harness";

const DAY = 86_400_000;
const T0 = new Date("2026-12-05T09:00:00.000Z");
const day = (n: number) => new Date(T0.getTime() + n * DAY);
const BEFORE = "2026-12-01T00:00:00.000Z";
const FONTS: PdfFonts = {
  regular: readFileSync(path.join(process.cwd(), "public/fonts/NotoSans-Regular.ttf")),
  bold: readFileSync(path.join(process.cwd(), "public/fonts/NotoSans-Bold.ttf")),
  devanagari: readFileSync(path.join(process.cwd(), "public/fonts/NotoSansDevanagari-Regular.ttf")),
};

let restore: () => void;
let vault: MockZeroKnowledgeDatabase;
let secrets: HandoverSecrets;
let vaultKey: CryptoKey;
const OWNER = "owner-1";

const mail = (who: string) => `${who}@example.com`;
const person = (id: string) => ({ id, name: id, email: mail(id), linkId: newLinkId(), createdAt: "t" });

function note(id: string, forWhom: string[], updatedAt = BEFORE) {
  vault.addVaultItem({
    id, subcategoryId: "banks.accounts", mimeType: "text/plain", ciphertextHex: "ab", ivHex: "cd", titleCiphertextHex: "ab", titleIvHex: "cd",
    createdAt: updatedAt, updatedAt, assignedBeneficiaryIds: forWhom,
  });
}

/** A copy of the notes as they are now, as the phone would upload it. */
async function copyFor(who: string, extra: { uploadedAt?: string; code?: string; version?: number; parts?: number; body?: string } = {}) {
  const theirs = vault.getVaultItems().filter((n) => n.assignedBeneficiaryIds.length === 0 || n.assignedBeneficiaryIds.includes(who));
  const [pdf] = await buildFamilyPdfs({
    lang: "en", ownerName: "Ramesh", beneficiaryName: who, code: extra.code ?? secrets.code, fonts: FONTS,
    notes: [{ title: "Locker", category: "Banks", body: extra.body ?? "Locker 447", updatedAt: BEFORE }],
  });
  vault.setFamilyCopy({
    beneficiaryId: who,
    handoverVersion: extra.version ?? secrets.version,
    parts: Array.from({ length: extra.parts ?? 1 }, () => Buffer.from(pdf).toString("base64")),
    noteIds: theirs.map((n) => n.id),
    notesUpdatedAt: theirs.map((n) => n.updatedAt).sort().at(-1) ?? null,
    uploadedAt: extra.uploadedAt ?? BEFORE,
  });
}

async function confirmBoth() {
  for (const [who, piece] of [["priya", secrets.witnessPiece], ["anita", secrets.beneficiaryPiece]] as const) {
    const { linkId } = [...vault.getWitnesses(), ...vault.getBeneficiaries()].find((p) => p.id === who)!;
    assert.ok((await requestHolderCode(linkId)).ok);
    assert.ok((await confirmDeath(linkId, lastCode(mail(who)), piece, T0)).ok);
  }
}

const run = (n: number) => runRelease(OWNER, vault, day(n));
const got = (who: string) => sentForTesting().filter((m) => m.to.email === mail(who) && !/^(code|confirm-other-side):/.test(m.idempotencyKey) && /^(handover-|no-)/.test(m.idempotencyKey));
const kinds = (who: string) => got(who).map((m) => m.idempotencyKey.split(":")[0]);
const codeIn = (m: EmailMessage) => m.text.match(/\b([0-9A-Z]{4}) ([0-9A-Z]{4}) ([0-9A-Z]{4}) ([0-9A-Z]{4})\b/)!.slice(1).join("");
const viewOf = (who: string) => {
  const v = holderView([...vault.getWitnesses(), ...vault.getBeneficiaries()].find((p) => p.id === who)!.linkId);
  assert.ok(v.ok);
  return v.data.state;
};

beforeEach(async () => {
  restore = quietConsole();
  resetServer();
  resetVaultsForTesting();
  process.env.LEGACRYPT_E2E = "1";
  sentForTesting().length = 0;
  authStore.users.set(OWNER, { id: OWNER, name: "Ramesh", email: mail("ramesh") } as never);
  authStore.usersByEmail.set(mail("ramesh"), OWNER);
  vault = vaultFor(OWNER);
  vaultKey = await importVaultKey(generateVaultKeyBytes());
  const made = await makeHandover(vaultKey);
  secrets = { ...made.secrets, version: vault.setHandover(made.upload).version };
  vault.addWitness(person("priya"));
  for (const b of ["anita", "arjun"]) vault.addBeneficiary({ ...person(b), relationship: "Child" });
});
afterEach(() => {
  delete process.env.LEGACRYPT_E2E;
  process.env.EMAIL_DRIVER = "console";
  restore();
});

describe("a Beneficiary with notes but no copy", () => {
  test("keeps the release open, pieces and all; the others get theirs now, and once", async () => {
    note("n1", []);
    await copyFor("anita");
    await confirmBoth();
    const first = await run(21);
    assert.equal(first.delivered, 1);
    assert.equal(first.failed, 1);
    assert.match(first.errors.join(), /arjun has notes but no family copy/);
    assert.deepEqual(kinds("anita"), ["handover-pdf", "handover-code"]);
    assert.equal(vault.getRelease()?.deliveredAt, undefined, "not over while someone is owed their notes");
    assert.ok(vault.getHandover()?.serverPiece, "the server's piece is kept");
    assert.equal(vault.markDelivered(), false, "the store itself refuses");

    for (const d of [22, 23, 60, 400]) assert.equal((await run(d)).failed, 1, `still said on day ${d}`);
    assert.equal(got("anita").length, 2, "nothing twice");
    assert.deepEqual(kinds("arjun"), ["no-copy-yet"], "told once that it is not here yet");
    assert.equal(vault.getAuditLogs().filter((e) => "event" in e && e.event === "deliveryWaiting").length, 1);
    assert.equal(viewOf("anita"), "delivered");
    assert.equal(viewOf("arjun"), "delayed");
    assert.equal(viewOf("priya"), "delayed");
  });

  test("nobody has a copy: nothing is called delivered", async () => {
    note("n1", []);
    await confirmBoth();
    const r = await run(21);
    assert.deepEqual([r.delivered, r.failed], [0, 2]);
    assert.equal(vault.getRelease()?.deliveredAt, undefined);
  });

  test("a copy that arrives later is sent, but only after the Owner's phone has had a week to stop it", async () => {
    note("n1", []);
    await copyFor("anita");
    await confirmBoth();
    await run(21);
    await copyFor("arjun", { uploadedAt: day(30).toISOString() });
    await run(30 + LATE_COPY_WAIT_DAYS - 1);
    assert.deepEqual(kinds("arjun"), ["no-copy-yet"], "whoever made it holds the Owner's unlocked phone");
    const r = await run(30 + LATE_COPY_WAIT_DAYS);
    assert.equal(r.delivered, 1);
    assert.deepEqual(kinds("arjun"), ["no-copy-yet", "handover-pdf", "handover-code"]);
    assert.ok(vault.getRelease()?.deliveredAt);
    assert.equal(vault.getHandover()?.serverPiece, "");
    assert.equal(got("anita").length, 2);
  });

  test("the state survives a restart", async () => {
    note("n1", []);
    await copyFor("anita");
    await confirmBoth();
    await run(21);
    const kept = MockZeroKnowledgeDatabase.fromSnapshot(JSON.parse(JSON.stringify(vault.toSnapshot())));
    assert.equal((await runRelease(OWNER, kept, day(22))).failed, 1);
    assert.equal(got("anita").length, 2);
  });
});

describe("a Beneficiary the Owner left nothing", () => {
  test("is told so, once, and does not keep the release open", async () => {
    note("n1", ["anita"]);
    await copyFor("anita");
    await confirmBoth();
    await run(21);
    await run(22);
    assert.deepEqual(kinds("arjun"), ["no-notes"]);
    assert.match(got("arjun")[0].text, /left no notes in legaCrypt addressed to you/);
    assert.ok(vault.getRelease()?.deliveredAt);
  });

  test("a note taken away from them takes their copy with it, at once", async () => {
    note("n1", ["arjun"]);
    await copyFor("arjun");
    vault.updateVaultItem("n1", { assignedBeneficiaryIds: ["anita"] });
    assert.equal(vault.getFamilyCopy("arjun"), undefined);
    note("n2", ["arjun"]);
    await copyFor("arjun");
    vault.deleteVaultItem("n2");
    assert.equal(vault.getFamilyCopy("arjun"), undefined);
  });

  test("with no Beneficiary left at all, nothing is called delivered", async () => {
    await confirmBoth();
    for (const b of ["anita", "arjun"]) vault.deleteBeneficiary(b);
    assert.equal((await run(21)).failed, 1);
    assert.equal(vault.getRelease()?.deliveredAt, undefined);
  });
});

describe("there is always something to send", () => {
  test("after a new code, the copies made before it are still sent, each with the code that opens it", async () => {
    note("n1", []);
    await copyFor("anita");
    await copyFor("arjun");
    // Two new codes in a row; the phone managed to make only Anita's copy again.
    const old = secrets;
    for (let i = 0; i < 2; i++) {
      const made = await makeHandover(vaultKey, secrets);
      secrets = { ...made.secrets, version: vault.setHandover(made.upload).version };
    }
    await copyFor("anita", { uploadedAt: "2026-12-02T00:00:00.000Z" });
    assert.ok(!JSON.stringify(vault.toSnapshot()).includes(old.code), "the older code is not stored readable");
    await confirmBoth();
    // On the server there is no window: the older code must open without one.
    const w = g.window;
    delete g.window;
    try {
      assert.equal((await run(21)).delivered, 2);
    } finally {
      g.window = w;
    }
    for (const [who, code] of [["anita", secrets.code], ["arjun", old.code]]) {
      const [pdfMail, codeMail] = got(who);
      assert.equal(codeIn(codeMail), code);
      await PDFDocument.load(Buffer.from(pdfMail.attachments![0].contentBase64, "base64"), { password: code });
      assert.equal(/changed something in the notes after that/.test(pdfMail.text), who === "arjun", "an older copy says that it is older");
    }
  });

  test("the older codes go as soon as no copy needs them, and a broken chain opens nothing", async () => {
    note("n1", []);
    await copyFor("anita");
    const made = await makeHandover(vaultKey, secrets);
    vault.setHandover(made.upload);
    assert.equal(vault.getHandover()?.older?.length, 1);
    await copyFor("anita", { version: 2, code: made.secrets.code });
    assert.equal(vault.getHandover()?.older, undefined);
    const wrong = await codesByVersion("WRONG", 2, [made.upload.previous!]);
    assert.deepEqual([...wrong.keys()], [2]);
    // A new code that does not pass the old one on: nothing pretends to open it.
    vault.setHandover((await makeHandover(vaultKey)).upload);
    assert.equal(vault.getHandover()?.older, undefined);
  });

  test("notes changed after the copy was made: the copy goes out, says so, and a newer one still follows", async () => {
    note("n1", []);
    await copyFor("anita");
    await copyFor("arjun");
    note("n2", ["anita"], "2026-12-03T00:00:00.000Z");
    await confirmBoth();
    const r = await run(21);
    assert.equal(r.delivered, 2);
    assert.match(got("anita")[0].text, /This copy was made on 1 December 2026/);
    assert.equal(vault.getRelease()?.deliveredAt, undefined, "the newer copy may still arrive");
    await run(22);
    assert.equal(got("anita").length, 2, "the older copy goes once");
    await copyFor("anita", { uploadedAt: day(25).toISOString(), body: "Newer" });
    await run(25 + LATE_COPY_WAIT_DAYS);
    assert.deepEqual(kinds("anita"), ["handover-pdf", "handover-code", "handover-pdf", "handover-code"]);
    assert.ok(vault.getRelease()?.deliveredAt);
  });

  test("a newer copy that never comes does not keep the pieces for ever", async () => {
    note("n1", ["anita"]);
    await copyFor("anita");
    note("n2", ["anita"], "2026-12-03T00:00:00.000Z");
    await confirmBoth();
    await run(21);
    await run(21 + NEWER_COPY_DAYS - 1);
    assert.equal(vault.getRelease()?.deliveredAt, undefined);
    await run(21 + NEWER_COPY_DAYS);
    assert.ok(vault.getRelease()?.deliveredAt);
  });
});

describe("really sent", () => {
  test("a second pass while the first is still sending neither repeats nor finishes for it", async () => {
    note("n1", ["anita"]);
    await copyFor("anita");
    await confirmBoth();
    await Promise.all([run(21), run(21), run(21)]);
    assert.deepEqual(kinds("anita"), ["handover-pdf", "handover-code"]);
  });

  test("a server whose email is only printed delivers nothing, and keeps everything", async () => {
    note("n1", ["anita"]);
    await copyFor("anita");
    await confirmBoth();
    const env = process.env as Record<string, string | undefined>;
    const before = env.NODE_ENV;
    delete env.LEGACRYPT_E2E;
    env.NODE_ENV = "development";
    try {
      const r = await run(21);
      assert.equal(r.delivered, 0);
      assert.equal(vault.getRelease()?.deliveredAt, undefined);
      assert.ok(vault.getHandover()?.serverPiece);
    } finally {
      env.NODE_ENV = before;
    }
    // Once a real driver is there, what was only printed is sent.
    env.LEGACRYPT_E2E = "1";
    assert.equal((await run(22)).delivered, 1);
    assert.deepEqual(kinds("anita"), ["handover-pdf", "handover-code"]);
  });

  test("the Owner stops it when some already have theirs: they are told, and the code must change", async () => {
    note("n1", []);
    await copyFor("anita");
    await confirmBoth();
    await run(21);
    const out = await stopByToken(vault.getRelease()!.stopToken);
    assert.ok(out.ok);
    assert.deepEqual(out.data.hadNotes, ["anita"]);
    const last = (who: string) => sentForTesting().filter((m) => m.to.email === mail(who)).at(-1)!;
    assert.match(last("anita").text, /Please delete both of our emails/);
    assert.match(last("priya").text, /nothing will be sent/);
    assert.equal(vault.getHandover()?.rotateNeeded, true);
    assert.equal((await run(40)).delivered, 0);
  });
});
