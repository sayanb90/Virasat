/**
 * The release rule (lib/handover/release.ts), as the Owner decided it on
 * 5 December 2026: a Witness AND a Beneficiary confirm, 21 days pass with
 * the Owner warned throughout, then each Beneficiary gets their PDF and,
 * separately, the code. Every piece is deleted afterwards.
 */

// The browser crypto helpers reach for window.crypto.
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { PDFDocument } from "@cantoo/pdf-lib";
import { getBillingAccount } from "@/lib/billing/accounts";
import { LIMITS } from "@/lib/auth/rateLimit";
import { authStore } from "@/lib/auth/store";
import * as flows from "@/lib/auth/flows";
import { buildNewAccount, buildRecoveryKit } from "@/lib/crypto/account";
import { generateVaultKeyBytes, importVaultKey } from "@/lib/crypto/keys";
import { listOutbox } from "@/lib/email/outbox";
import { sentForTesting } from "@/lib/email";
import { setPushDriverForTesting } from "@/lib/push";
import { deriveHandoverCode, newPiece, pieceHash } from "@/lib/handover/code";
import { buildFamilyPdfs, type PdfFonts } from "@/lib/handover/pdf";
import {
  checkHolder,
  confirmDeath,
  holderView,
  readiness,
  replaceHandover,
  requestHolderCode,
  runRelease,
  stopByToken,
  stopForOwner,
  WARNING_DAYS,
} from "@/lib/handover/release";
import { makeHandover, type HandoverSecrets } from "@/lib/handover/setup";
import { newLinkId, resetVaultsForTesting, vaultFor, MockZeroKnowledgeDatabase } from "@/lib/state/mockDatabase";
import { lastCode, quietConsole, resetServer } from "./harness";

const DAY = 86_400_000;
const FONTS: PdfFonts = {
  regular: readFileSync(path.join(__dirname, "../../public/fonts/NotoSans-Regular.ttf")),
  bold: readFileSync(path.join(__dirname, "../../public/fonts/NotoSans-Bold.ttf")),
  devanagari: readFileSync(path.join(__dirname, "../../public/fonts/NotoSansDevanagari-Regular.ttf")),
};

interface Setup {
  userId: string;
  vault: MockZeroKnowledgeDatabase;
  secrets: HandoverSecrets;
  witnesses: Array<{ id: string; email: string; linkId: string }>;
  beneficiaries: Array<{ id: string; email: string; linkId: string }>;
}

/** Ramesh, with two Witnesses, two Beneficiaries, a code and a family copy each. */
async function setUp(): Promise<Setup> {
  const email = "ramesh@example.com";
  assert.ok((await flows.startSignup(email)).ok);
  const verified = flows.verifySignupCode({ email, code: authStore.lastCodesForTesting.get(email)! });
  assert.ok(verified.ok);
  const account = await buildNewAccount("Mango-River-Lamp-42");
  const kit = await buildRecoveryKit(account.vaultKeyBytes);
  const done = await flows.completeSignup({ signupTicket: verified.data.signupTicket, name: "Ramesh", ...account.send, recovery: kit.send });
  assert.ok(done.ok);
  const userId = authStore.usersByEmail.get(email)!;
  const vault = vaultFor(userId);

  const vaultKey = await importVaultKey(generateVaultKeyBytes());
  const { upload, secrets } = await makeHandover(vaultKey);
  const { version } = vault.setHandover(upload);
  const person = (id: string, mail: string) => ({ id, name: id, email: mail, linkId: newLinkId(), createdAt: "t" });
  const witnesses = [person("wit-priya", "priya@example.com"), person("wit-rahul", "rahul@example.com")];
  for (const w of witnesses) vault.addWitness(w);
  const beneficiaries = [person("ben-anita", "anita@example.com"), person("ben-arjun", "arjun@example.com")];
  for (const b of beneficiaries) {
    vault.addBeneficiary({ ...b, relationship: "Child" });
    const parts = await buildFamilyPdfs({
      lang: "en",
      ownerName: "Ramesh",
      beneficiaryName: b.id,
      notes: [{ title: `For ${b.id}`, category: "Banks", body: "Locker 447 at the Jayanagar branch.", updatedAt: "2026-12-01T00:00:00.000Z" }],
      code: secrets.code,
      fonts: FONTS,
    });
    vault.setFamilyCopy({
      beneficiaryId: b.id,
      handoverVersion: version,
      parts: parts.map((p) => Buffer.from(p).toString("base64")),
      noteIds: ["n1"],
      notesUpdatedAt: "2026-12-01T00:00:00.000Z",
      uploadedAt: "2026-12-01T00:00:00.000Z",
    });
  }
  return { userId, vault, secrets: { ...secrets, version }, witnesses, beneficiaries };
}

/** A holder confirms as the handover page does: ask for a code, then send it with the piece. */
async function confirm(holder: { email: string; linkId: string }, piece: string, at: Date) {
  assert.ok((await requestHolderCode(holder.linkId)).ok);
  return confirmDeath(holder.linkId, lastCode(holder.email), piece, at);
}

/** Keys of the emails sent to an address, oldest first (the outbox lists newest first). */
const keysTo = (email: string) =>
  listOutbox()
    .filter((e) => e.to === email && e.status === "sent")
    .map((e) => e.idempotencyKey)
    .reverse();

let restore: () => void;
beforeEach(() => {
  restore = quietConsole();
  resetServer();
  resetVaultsForTesting();
  process.env.LEGACRYPT_E2E = "1";
  sentForTesting().length = 0;
});
afterEach(() => {
  delete process.env.LEGACRYPT_E2E;
  restore();
});

const T0 = new Date("2026-12-05T09:00:00.000Z");

describe("who must confirm", () => {
  test("both Witnesses together are not enough", async () => {
    const s = await setUp();
    assert.equal((await confirm(s.witnesses[0], s.secrets.witnessPiece, T0)).ok, true);
    const second = await confirm(s.witnesses[1], s.secrets.witnessPiece, T0);
    assert.ok(second.ok && second.data.state === "waiting");
    assert.equal(s.vault.getRelease()?.coolingOffEndsAt, undefined);
    const run = await runRelease(s.userId, s.vault, new Date(T0.getTime() + 29 * DAY));
    assert.equal(run.delivered, 0);
    assert.equal(s.vault.getRelease()?.deliveredAt, undefined);
  });

  test("every Beneficiary together is not enough", async () => {
    const s = await setUp();
    for (const b of s.beneficiaries) assert.ok((await confirm(b, s.secrets.beneficiaryPiece, T0)).ok);
    assert.equal(s.vault.getRelease()?.coolingOffEndsAt, undefined);
    assert.equal((await runRelease(s.userId, s.vault, new Date(T0.getTime() + 29 * DAY))).delivered, 0);
  });

  test("the first to confirm asks the other side, and the Owner is warned by email", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    for (const b of s.beneficiaries) assert.ok(keysTo(b.email).some((k) => k.startsWith("confirm-other-side:")), b.email);
    assert.ok(keysTo("ramesh@example.com").some((k) => k.startsWith("release-warning:")));
    // The other Witness is not asked: the rule needs a Beneficiary now.
    assert.deepEqual(keysTo(s.witnesses[1].email).filter((k) => k.startsWith("confirm-other-side:")), []);
    const view = holderView(s.witnesses[0].linkId);
    assert.ok(view.ok && view.data.confirmed && view.data.state === "waiting");
  });

  test("a Witness and a Beneficiary start the 21 days, in either order", async () => {
    for (const order of ["witness-first", "beneficiary-first"]) {
      resetServer();
      resetVaultsForTesting();
      const s = await setUp();
      const w = () => confirm(s.witnesses[1], s.secrets.witnessPiece, T0);
      const b = () => confirm(s.beneficiaries[0], s.secrets.beneficiaryPiece, T0);
      const [first, second] = order === "witness-first" ? [w, b] : [b, w];
      assert.ok((await first()).ok);
      const out = await second();
      assert.ok(out.ok, order);
      assert.equal(out.data.state, "cooling_off");
      assert.equal(out.data.deliverOn, new Date(T0.getTime() + 21 * DAY).toISOString(), order);
    }
  });
});

describe("what a confirmation must carry", () => {
  test("the emailed code: without it, or with a wrong one, nothing is recorded", async () => {
    const s = await setUp();
    await requestHolderCode(s.witnesses[0].linkId);
    const wrong = lastCode(s.witnesses[0].email) === "000000" ? "111111" : "000000";
    assert.equal((await confirmDeath(s.witnesses[0].linkId, wrong, s.secrets.witnessPiece, T0)).ok, false);
    assert.equal((await confirmDeath(s.witnesses[0].linkId, undefined, s.secrets.witnessPiece, T0)).ok, false);
    assert.equal(s.vault.getRelease(), null);
  });

  test("their own role's piece, from the newest email: any other piece is refused", async () => {
    const s = await setUp();
    // The Beneficiaries' piece in a Witness's hands.
    assert.equal((await confirm(s.witnesses[0], s.secrets.beneficiaryPiece, T0)).ok, false);
    // A made-up piece.
    assert.equal((await confirm(s.witnesses[0], newPiece(), T0)).ok, false);
    // An email from before the code was made again.
    const old = s.secrets.witnessPiece;
    const { upload } = await makeHandover(await importVaultKey(generateVaultKeyBytes()));
    s.vault.setHandover(upload);
    const refused = await confirm(s.witnesses[0], old, T0);
    assert.ok(!refused.ok && /not the newest email/.test(refused.error));
    assert.equal(s.vault.getRelease(), null);
  });

  test("an unknown link is refused before anything is sent", async () => {
    await setUp();
    assert.equal((await requestHolderCode("not-a-real-link-id-at-all")).ok, false);
    assert.equal(holderView("x").ok, false);
  });

  test('"Check it works" takes only the hash, and marks the person as checked', async () => {
    const s = await setUp();
    const hash = await pieceHash("witness", s.secrets.witnessPiece);
    assert.ok((await checkHolder(s.witnesses[0].linkId, hash)).ok);
    assert.ok(s.vault.getWitnesses()[0].checkedAt);
    assert.equal((await checkHolder(s.witnesses[1].linkId, await pieceHash("beneficiary", s.secrets.witnessPiece))).ok, false);
    assert.equal(s.vault.getRelease(), null, "checking starts nothing");
  });
});

describe("the 21 days", () => {
  test("the Owner is warned on days 0, 7, 14, 18 and 20, once each", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    await confirm(s.beneficiaries[0], s.secrets.beneficiaryPiece, T0);
    for (let day = 0; day < 21; day++) {
      // Twice a day, as a job retrying would.
      await runRelease(s.userId, s.vault, new Date(T0.getTime() + day * DAY + 3_600_000));
      await runRelease(s.userId, s.vault, new Date(T0.getTime() + day * DAY + 7_200_000));
    }
    const steps = keysTo("ramesh@example.com")
      .filter((k) => k.startsWith("release-warning:"))
      .map((k) => k.split(":").pop());
    assert.deepEqual(steps, ["first", ...WARNING_DAYS.map((d) => `cool-${d}`)]);
    assert.equal(s.vault.getRelease()?.deliveredAt, undefined, "nothing goes before day 21");
  });

  test("a check-in stops it, deletes the pieces, and tells the people who confirmed", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    await confirm(s.beneficiaries[0], s.secrets.beneficiaryPiece, T0);
    assert.equal(await stopForOwner(s.userId, s.vault, "releaseStoppedByCheckIn"), true);
    assert.equal(s.vault.getRelease(), null);
    assert.ok(!JSON.stringify(s.vault.toSnapshot()).includes(s.secrets.witnessPiece), "the Witness piece was kept");
    assert.ok(!JSON.stringify(s.vault.toSnapshot()).includes(s.secrets.beneficiaryPiece), "the Beneficiary piece was kept");
    for (const who of [s.witnesses[0].email, s.beneficiaries[0].email]) {
      assert.ok(keysTo(who).some((k) => k.startsWith("release-stopped:")), who);
    }
    assert.equal((await runRelease(s.userId, s.vault, new Date(T0.getTime() + 30 * DAY))).delivered, 0);
  });

  test("the link in the warning stops it, once", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    const token = s.vault.getRelease()!.stopToken;
    assert.ok((await stopByToken(token)).ok);
    assert.equal(s.vault.getRelease(), null);
    assert.equal((await stopByToken(token)).ok, false);
    assert.equal((await stopByToken("short")).ok, false);
  });

  test("the link always works, however busy the Owner's network was; only wrong links are held back", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    const { POST } = await import("@/app/api/handover/stop/route");
    const stop = async (token: string) =>
      (await POST(new Request("http://legacrypt.test/api/handover/stop", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-forwarded-for": "203.0.113.9" },
        body: JSON.stringify({ token }),
      }))).status;
    const wrong: number[] = [];
    for (let i = 0; i < LIMITS.code.max + 2; i++) wrong.push(await stop("w".repeat(43)));
    assert.deepEqual([wrong[0], wrong.at(-1)], [404, 429]);
    assert.equal(await stop(s.vault.getRelease()!.stopToken), 200, "the Owner, on that same network");
    assert.equal(s.vault.getRelease(), null);
  });

  test("a new code stops it too: the pieces it was built on are no longer the code", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    await confirm(s.beneficiaries[0], s.secrets.beneficiaryPiece, T0);
    const { upload } = await makeHandover(await importVaultKey(generateVaultKeyBytes()));
    await replaceHandover(s.userId, s.vault, upload);
    assert.equal(s.vault.getRelease(), null);
    assert.ok(keysTo(s.witnesses[0].email).some((k) => k.startsWith("release-stopped:")), "the Witness is told");
  });

  test("the alarm: a release needs a code, a Witness and a Beneficiary who have their email", async () => {
    const s = await setUp();
    assert.deepEqual(readiness(s.vault).missing, ["witness", "beneficiary"], "named, but nobody sent their email yet");
    s.vault.markHolder(s.witnesses[0].id, "sentAt");
    s.vault.markHolder(s.beneficiaries[0].id, "sentAt");
    assert.deepEqual(readiness(s.vault), { ready: true, missing: [] });
    s.vault.deleteWitness(s.witnesses[1].id);
    assert.deepEqual(readiness(s.vault).missing, ["code"], "someone removed: a new code is needed");
  });

  test("a confirmation nobody matches is closed after 30 days, piece and all", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    await runRelease(s.userId, s.vault, new Date(T0.getTime() + 29 * DAY));
    assert.ok(s.vault.getRelease());
    await runRelease(s.userId, s.vault, new Date(T0.getTime() + 30 * DAY));
    assert.equal(s.vault.getRelease(), null);
    assert.ok(!JSON.stringify(s.vault.toSnapshot()).includes(s.secrets.witnessPiece));
  });
});

describe("nothing is delivered until the Owner has been warned", () => {
  /** Runs `fn` with every email refused by the provider. */
  async function withoutEmail<T>(fn: () => Promise<T>): Promise<T> {
    const before = process.env.EMAIL_DRIVER;
    process.env.EMAIL_DRIVER = "brevo"; // no API key: every send fails
    try {
      return await fn();
    } finally {
      if (before === undefined) delete process.env.EMAIL_DRIVER;
      else process.env.EMAIL_DRIVER = before;
    }
  }
  /** Both sides confirm, with the Owner's warnings failing. */
  async function confirmedUnwarned(s: Setup) {
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    assert.ok((await requestHolderCode(s.beneficiaries[0].linkId)).ok);
    const code = lastCode(s.beneficiaries[0].email);
    await withoutEmail(() => confirmDeath(s.beneficiaries[0].linkId, code, s.secrets.beneficiaryPiece, T0));
  }
  function phone(s: Setup) {
    authStore.devices.set("dev-1", { id: "dev-1", userId: s.userId } as never);
    authStore.pushTokens.set("dev-1", { token: "t", platform: "android", updatedAt: "t" });
  }
  let pushes: string[];
  let pushOk: boolean;
  beforeEach(() => {
    pushes = [];
    pushOk = true;
    setPushDriverForTesting({
      name: "test",
      delivers: true,
      async send(m) {
        if (!pushOk) return { ok: false, error: "down" };
        pushes.push(m.body);
        return { ok: true };
      },
    });
  });
  afterEach(() => setPushDriverForTesting(null));

  test("when every warning is refused, the release is held and says so, however long it takes", async () => {
    const s = await setUp();
    await confirmedUnwarned(s);
    for (const day of [1, 21, 60]) {
      const run = await withoutEmail(() => runRelease(s.userId, s.vault, new Date(T0.getTime() + day * DAY)));
      assert.equal(run.delivered, 0);
      assert.match(run.errors.join(), /release held/);
    }
    assert.equal(s.vault.getRelease()?.deliveredAt, undefined);
    assert.ok(s.vault.getRelease()?.witness?.piece, "nothing is lost while it waits");
  });

  test("the Owner still gets all 21 days once a warning gets through, and the email names the new date", async () => {
    const s = await setUp();
    await confirmedUnwarned(s);
    const day30 = new Date(T0.getTime() + 30 * DAY);
    assert.equal((await runRelease(s.userId, s.vault, day30)).warned, 1);
    const ends = new Date(day30.getTime() + 21 * DAY);
    assert.equal(s.vault.getRelease()?.coolingOffEndsAt, ends.toISOString());
    const mail = sentForTesting().filter((m) => m.idempotencyKey.endsWith(":cool-0")).at(-1)!;
    assert.match(mail.subject, /25 January 2027/);
    assert.equal((await runRelease(s.userId, s.vault, new Date(ends.getTime() - DAY))).delivered, 0);
    assert.equal((await runRelease(s.userId, s.vault, ends)).delivered, 2);
  });

  test("a phone is tried even when the email fails, once a step, and is enough to start the 21 days", async () => {
    const s = await setUp();
    phone(s);
    await confirmedUnwarned(s);
    assert.equal(s.vault.getRelease()?.ownerWarnedAt, T0.toISOString());
    assert.match(pushes.at(-1)!, /in 21 days/);
    const count = pushes.length;
    await withoutEmail(() => runRelease(s.userId, s.vault, new Date(T0.getTime() + DAY)));
    assert.equal(pushes.length, count, "the email is retried, the phone is not buzzed again");
    assert.equal((await runRelease(s.userId, s.vault, new Date(T0.getTime() + 2 * DAY))).warned, 1, "the email catches up");
  });

  test("a phone that cannot be reached is not a warning", async () => {
    const s = await setUp();
    phone(s);
    pushOk = false;
    await confirmedUnwarned(s);
    assert.equal(s.vault.getRelease()?.ownerWarnedAt, undefined);
  });

  test("an alert or an email that is only printed is not a warning", async () => {
    const s = await setUp();
    phone(s);
    setPushDriverForTesting(null); // the default: printed, not sent
    await confirmedUnwarned(s);
    assert.equal(s.vault.getRelease()?.ownerWarnedAt, undefined, "the alert was only printed");

    // Email printed too, as on a server nobody has set up.
    const env = process.env as Record<string, string | undefined>;
    const [mode, harness] = [env.NODE_ENV, env.LEGACRYPT_E2E];
    env.NODE_ENV = "development";
    delete env.LEGACRYPT_E2E;
    try {
      const run = await runRelease(s.userId, s.vault, new Date(T0.getTime() + 60 * DAY));
      assert.deepEqual([run.warned, run.delivered, run.failed], [0, 0, 1]);
      assert.equal(s.vault.getRelease()?.ownerWarnedAt, undefined);
    } finally {
      env.NODE_ENV = mode;
      if (harness) env.LEGACRYPT_E2E = harness;
    }
    // The warning was never sent, so it is still sent once it can be.
    assert.equal((await runRelease(s.userId, s.vault, new Date(T0.getTime() + 61 * DAY))).warned, 1);
    assert.ok(s.vault.getRelease()?.ownerWarnedAt);
  });

  test("a restart just after the warning went out does not hold the release for ever", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    await confirm(s.beneficiaries[0], s.secrets.beneficiaryPiece, T0);
    const snap = s.vault.toSnapshot() as { release: { ownerWarnedAt?: string } };
    delete snap.release.ownerWarnedAt;
    const vault = MockZeroKnowledgeDatabase.fromSnapshot(snap as never);
    const at = new Date(T0.getTime() + DAY);
    await runRelease(s.userId, vault, at);
    assert.equal(vault.getRelease()?.ownerWarnedAt, at.toISOString());
  });
});

describe("delivery", () => {
  test("each Beneficiary gets their PDF, then the code that opens it; then every piece is deleted", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    await confirm(s.beneficiaries[1], s.secrets.beneficiaryPiece, T0);
    const run = await runRelease(s.userId, s.vault, new Date(T0.getTime() + 21 * DAY));
    assert.equal(run.delivered, 2);

    for (const b of s.beneficiaries) {
      const mine = sentForTesting().filter((m) => m.to.email === b.email && /^handover-(pdf|code):/.test(m.idempotencyKey));
      assert.deepEqual(mine.map((m) => m.idempotencyKey.split(":")[0]), ["handover-pdf", "handover-code"], `${b.email}: PDF first, then the code`);
      const [pdfMail, codeMail] = mine;
      assert.equal(codeMail.attachments, undefined, "the code email carries nothing else");
      const code = codeMail.text.match(/\b([0-9A-Z]{4}) ([0-9A-Z]{4}) ([0-9A-Z]{4}) ([0-9A-Z]{4})\b/)!.slice(1).join("");
      assert.equal(code, s.secrets.code);
      assert.ok(!pdfMail.text.replace(/\s/g, "").includes(code), "the PDF email does not carry the code");
      const pdf = Buffer.from(pdfMail.attachments![0].contentBase64, "base64");
      await PDFDocument.load(pdf, { password: code });
      await assert.rejects(PDFDocument.load(pdf, { password: "" }));
    }
    // No Witness is ever sent the notes or the code.
    for (const w of s.witnesses) {
      assert.deepEqual(sentForTesting().filter((m) => m.to.email === w.email && /^handover-/.test(m.idempotencyKey)), []);
    }

    const stored = JSON.stringify(s.vault.toSnapshot());
    for (const piece of [s.secrets.witnessPiece, s.secrets.beneficiaryPiece]) assert.ok(!stored.includes(piece));
    assert.equal(s.vault.getHandover()?.serverPiece, "");
    assert.ok(s.vault.getRelease()?.deliveredAt);
    assert.equal(getBillingAccount(s.userId)?.state, "released", "billing learns of it, and saw the Owner was warned");

    const again = await runRelease(s.userId, s.vault, new Date(T0.getTime() + 22 * DAY));
    assert.equal(again.delivered, 0, "delivered once");
    assert.equal((await stopByToken(s.vault.getRelease()!.stopToken)).ok, false, "too late to stop");
  });

  test("a failed send keeps the pieces, and the next run finishes the job without repeating what went", async () => {
    const s = await setUp();
    await confirm(s.witnesses[0], s.secrets.witnessPiece, T0);
    await confirm(s.beneficiaries[0], s.secrets.beneficiaryPiece, T0);
    process.env.EMAIL_DRIVER = "nonsense";
    const failed = await runRelease(s.userId, s.vault, new Date(T0.getTime() + 21 * DAY));
    assert.equal(failed.failed, 2);
    assert.equal(s.vault.getRelease()?.deliveredAt, undefined);
    assert.ok(s.vault.getHandover()?.serverPiece);

    process.env.EMAIL_DRIVER = "console";
    const retried = await runRelease(s.userId, s.vault, new Date(T0.getTime() + 22 * DAY));
    assert.equal(retried.delivered, 2);
    assert.ok(s.vault.getRelease()?.deliveredAt);
  });
});

describe("nothing legaCrypt stores opens a family PDF on its own (SCRUM-40)", () => {
  /** Every 32-hex-character value in the stored vault: the candidates for a piece. */
  const candidates = (vault: MockZeroKnowledgeDatabase) => [
    ...new Set(JSON.stringify(vault.toSnapshot()).match(/\b[0-9a-f]{32}\b/g) ?? []),
  ];

  async function anyTripleMakes(code: string, values: string[]): Promise<boolean> {
    for (const a of values) for (const b of values) for (const c of values) {
      if ((await deriveHandoverCode(a, b, c)) === code) return true;
    }
    return false;
  }

  test("before anyone confirms, and with only one side confirmed, no stored values make the code", async () => {
    const s = await setUp();
    const stored = JSON.stringify(s.vault.toSnapshot());
    assert.ok(!/PRIVATE KEY|privateKeyPem|publicKeyPem/.test(stored), "an RSA key is stored");
    assert.ok(!stored.includes(s.secrets.code), "the code is stored whole");
    assert.equal(await anyTripleMakes(s.secrets.code, candidates(s.vault)), false);

    // Both Witnesses confirm: legaCrypt now holds its own piece and the Witness piece.
    for (const w of s.witnesses) await confirm(w, s.secrets.witnessPiece, T0);
    assert.equal(await anyTripleMakes(s.secrets.code, candidates(s.vault)), false);
  });

  test("the sealed copy on the server is ciphertext under the Owner's vault key", async () => {
    const s = await setUp();
    const sealed = s.vault.getHandover()!.sealed.ciphertextHex;
    for (const secret of [s.secrets.code, s.secrets.witnessPiece, s.secrets.beneficiaryPiece]) {
      assert.ok(!sealed.includes(secret) && !sealed.includes(Buffer.from(secret).toString("hex")));
    }
  });
});
