/** What a stolen database holds while a release waits, and losing the key that protects it (SCRUM-403). */
const g = globalThis as { window?: unknown };
if (!g.window) g.window = globalThis;

import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { authStore } from "@/lib/auth/store";
import { generateVaultKeyBytes, importVaultKey } from "@/lib/crypto/keys";
import { sentForTesting } from "@/lib/email";
import { newPiece } from "@/lib/handover/code";
import { isSealed, openPiece, pieceKeyId, productionPieceKeyProblem, sealPiece } from "@/lib/handover/pieceKey";
import { confirmDeath, holderView, requestHolderCode, runRelease, stopByToken } from "@/lib/handover/release";
import { makeHandover, type HandoverSecrets } from "@/lib/handover/setup";
import { takeSnapshot, restoreSnapshot } from "@/lib/persistence/snapshot";
import { newLinkId, resetVaultsForTesting, vaultFor } from "@/lib/state/mockDatabase";
import { lastCode, quietConsole, resetServer } from "./harness";

const DAY = 86_400_000;
const T0 = new Date("2026-12-05T09:00:00.000Z");
const day = (n: number) => new Date(T0.getTime() + n * DAY);
const KEY = { a: "a1".repeat(32), b: "b2".repeat(32) };
const OWNER = "owner-1";
let restore: () => void;
let secrets: HandoverSecrets;

const people = () => [...vaultFor(OWNER).getWitnesses(), ...vaultFor(OWNER).getBeneficiaries()];
const linkOf = (id: string) => people().find((p) => p.id === id)!.linkId;
const mailsTo = (id: string) => sentForTesting().filter((m) => m.to.email === `${id}@example.com`);
const mails = (id: string, kind: string) => mailsTo(id).filter((m) => m.idempotencyKey.startsWith(`${kind}:`));
const pieceOf = (id: string) => (id === "anita" ? secrets.beneficiaryPiece : secrets.witnessPiece);

async function confirm(id: string, at: Date) {
  assert.ok((await requestHolderCode(linkOf(id))).ok);
  return confirmDeath(linkOf(id), lastCode(`${id}@example.com`), pieceOf(id), at);
}
/** The server stops and starts again on the same database, with these settings. */
function restart(env: { HANDOVER_PIECE_KEY?: string; HANDOVER_PIECE_KEY_OLD?: string }) {
  const saved = JSON.parse(JSON.stringify(takeSnapshot()));
  for (const k of ["HANDOVER_PIECE_KEY", "HANDOVER_PIECE_KEY_OLD"] as const) {
    if (env[k]) process.env[k] = env[k];
    else delete process.env[k];
  }
  restoreSnapshot(saved);
}

beforeEach(async () => {
  restore = quietConsole();
  resetServer();
  resetVaultsForTesting();
  process.env.LEGACRYPT_E2E = "1";
  process.env.HANDOVER_PIECE_KEY = KEY.a;
  sentForTesting().length = 0;
  authStore.users.set(OWNER, { id: OWNER, name: "Ramesh", email: "ramesh@example.com" } as never);
  authStore.usersByEmail.set("ramesh@example.com", OWNER);
  const vault = vaultFor(OWNER);
  const made = await makeHandover(await importVaultKey(generateVaultKeyBytes()));
  secrets = { ...made.secrets, version: vault.setHandover(made.upload).version };
  const person = (id: string) => ({ id, name: id, email: `${id}@example.com`, linkId: newLinkId(), createdAt: "t" });
  for (const w of ["priya", "rahul"]) vault.addWitness(person(w));
  vault.addBeneficiary({ ...person("anita"), relationship: "Daughter" });
  vault.addVaultItem({ id: "n1", subcategoryId: "banks.accounts", mimeType: "text/plain", ciphertextHex: "ab", ivHex: "cd", createdAt: "2026-12-01", updatedAt: "2026-12-01", assignedBeneficiaryIds: [] });
  vault.setFamilyCopy({ beneficiaryId: "anita", handoverVersion: 1, parts: ["JVBERi0="], noteIds: ["n1"], notesUpdatedAt: "2026-12-01", uploadedAt: "2026-12-01T00:00:00.000Z" });
});
afterEach(() => {
  delete process.env.LEGACRYPT_E2E;
  delete process.env.HANDOVER_PIECE_KEY;
  delete process.env.HANDOVER_PIECE_KEY_OLD;
  restore();
});

describe("a stolen database while a release waits", () => {
  test("holds neither side's piece, nor the code, nor a link that stops the release", async () => {
    await confirm("priya", T0);
    await confirm("anita", T0);
    const token = vaultFor(OWNER).getRelease()!.stopToken;
    const dump = JSON.stringify(takeSnapshot());
    for (const secret of [secrets.witnessPiece, secrets.beneficiaryPiece, secrets.code, token, KEY.a]) assert.ok(!dump.includes(secret));
    assert.ok(!Buffer.from(dump).toString("latin1").includes(Buffer.from(secrets.witnessPiece).toString("base64url")));
    // And the release goes through all the same.
    assert.equal((await runRelease(OWNER, vaultFor(OWNER), day(21))).delivered, 1);
    assert.match(mails("anita", "handover-code")[0].text.replace(/ /g, ""), new RegExp(secrets.code));
  });

  test("is not written again on every look: what is stored changes only when the release does", async () => {
    await confirm("priya", T0);
    const before = JSON.stringify(vaultFor(OWNER).toSnapshot());
    vaultFor(OWNER).sealRelease();
    vaultFor(OWNER).getRelease();
    assert.equal(JSON.stringify(vaultFor(OWNER).toSnapshot()), before);
  });

  test("a release saved before pieces were sealed still works, and is sealed on the next pass", async () => {
    await confirm("priya", T0);
    await confirm("anita", T0);
    const snap = JSON.parse(JSON.stringify(takeSnapshot()));
    const release = snap.vaults[0].vault.release;
    release.witness.piece = secrets.witnessPiece;
    release.beneficiary.piece = secrets.beneficiaryPiece;
    delete release.stopTokenHashes;
    release.stopToken = "an-old-link-token-that-was-emailed-already-1234";
    restoreSnapshot(snap);
    const vault = vaultFor(OWNER);
    assert.ok(vault.isStopToken(release.stopToken), "before the first pass");
    await runRelease(OWNER, vault, day(1));
    const dump = JSON.stringify(vault.toSnapshot());
    for (const s of [secrets.witnessPiece, secrets.beneficiaryPiece, release.stopToken]) assert.ok(!dump.includes(s));
    assert.ok(vault.isStopToken(release.stopToken), "the link the Owner already has");
    assert.equal((await runRelease(OWNER, vault, day(21))).delivered, 1);
  });
});

describe("the key is lost, or changed", () => {
  test("both sides are asked again, once; they can confirm, and the notes go", async () => {
    await confirm("priya", T0);
    await confirm("anita", T0);
    const oldLink = vaultFor(OWNER).getRelease()!.stopToken;
    restart({ HANDOVER_PIECE_KEY: KEY.b });
    const vault = vaultFor(OWNER);
    assert.equal((await runRelease(OWNER, vault, day(8))).failed, 2);
    await runRelease(OWNER, vault, day(9));
    for (const who of ["priya", "rahul", "anita"]) assert.equal(mails(who, "confirm-again").length, 1, who);

    // The page offers to confirm again to the very person who already did.
    const view = holderView(linkOf("priya"));
    assert.ok(view.ok && !view.data.confirmed && view.data.state === "cooling_off");

    // Nobody answers in time: nothing goes, nothing is called sent.
    assert.equal((await runRelease(OWNER, vault, day(22))).delivered, 0);
    assert.equal(vault.getRelease()?.deliveredAt, undefined);

    const warned = mails("ramesh", "release-warning").length;
    assert.ok((await confirm("rahul", day(23))).ok, "the other Witness will do");
    assert.ok((await confirm("anita", day(23))).ok);
    assert.equal(mails("ramesh", "release-warning").length, warned, "the 21 days are not started again");
    const again = holderView(linkOf("rahul"));
    assert.ok(again.ok && again.data.confirmed);
    assert.equal((await runRelease(OWNER, vault, day(23))).delivered, 1);
    assert.match(mails("anita", "handover-code")[0].text.replace(/ /g, ""), new RegExp(secrets.code));
    assert.ok(!vault.isStopToken(oldLink) || vault.getRelease()?.deliveredAt);
  });

  test("the Owner's old link still stops it, and so does a link sent with the new key", async () => {
    for (const which of ["old", "new"]) {
      await confirm("priya", T0);
      const oldLink = vaultFor(OWNER).getRelease()!.stopToken;
      restart({ HANDOVER_PIECE_KEY: KEY.b });
      await runRelease(OWNER, vaultFor(OWNER), day(1));
      const newLink = vaultFor(OWNER).getRelease()!.stopToken;
      assert.notEqual(newLink, oldLink);
      assert.ok((await stopByToken(which === "old" ? oldLink : newLink)).ok, which);
      restart({ HANDOVER_PIECE_KEY: KEY.a });
    }
  });

  test("the old key kept beside the new one, or put back, opens what it sealed", async () => {
    await confirm("priya", T0);
    await confirm("anita", T0);
    restart({ HANDOVER_PIECE_KEY: KEY.b, HANDOVER_PIECE_KEY_OLD: KEY.a });
    assert.equal((await runRelease(OWNER, vaultFor(OWNER), day(1))).failed, 0);
    restart({ HANDOVER_PIECE_KEY: KEY.b });
    assert.equal((await runRelease(OWNER, vaultFor(OWNER), day(2))).failed, 2);
    restart({ HANDOVER_PIECE_KEY: KEY.a });
    assert.equal((await runRelease(OWNER, vaultFor(OWNER), day(21))).delivered, 1);
  });
});

describe("the key itself", () => {
  test("a sealed piece opens only for its own release and side, and only whole", () => {
    const piece = newPiece();
    const sealed = sealPiece(piece, "rel-1", "witness");
    assert.ok(isSealed(sealed) && sealed.includes(pieceKeyId()));
    assert.notEqual(sealed, sealPiece(piece, "rel-1", "witness"));
    assert.equal(openPiece(sealed, "rel-1", "witness"), piece);
    assert.equal(openPiece(sealed, "rel-2", "witness"), null);
    assert.equal(openPiece(sealed, "rel-1", "beneficiary"), null);
    assert.equal(openPiece(sealed.slice(0, -2) + (sealed.endsWith("AA") ? "BB" : "AA"), "rel-1", "witness"), null);
    assert.equal(openPiece("sealed1.x", "rel-1", "witness"), null);
    assert.equal(openPiece("", "rel-1", "witness"), null);
  });

  test("production refuses to start without one, with a bad one, or with the development one", () => {
    const prod = { NODE_ENV: "production" };
    assert.match(productionPieceKeyProblem(prod)!, /HANDOVER_PIECE_KEY is not set.*openssl rand -hex 32/);
    assert.match(productionPieceKeyProblem({ ...prod, LEGACRYPT_E2E: "1" })!, /is not set/, "the harness has its own");
    assert.match(productionPieceKeyProblem({ ...prod, HANDOVER_PIECE_KEY: "short" })!, /64 random hex/);
    assert.match(productionPieceKeyProblem({ ...prod, HANDOVER_PIECE_KEY: "00".repeat(31) + "01" })!, /64 random hex/);
    assert.match(productionPieceKeyProblem({ ...prod, HANDOVER_PIECE_KEY: KEY.a, HANDOVER_PIECE_KEY_OLD: "x" })!, /_OLD/);
    assert.equal(productionPieceKeyProblem({ ...prod, HANDOVER_PIECE_KEY: KEY.a, HANDOVER_PIECE_KEY_OLD: `${KEY.b}, ${KEY.b}` }), null);
    assert.equal(productionPieceKeyProblem({ NODE_ENV: "development" }), null);
    // Even if the check at start were passed by, nothing is sealed with the development key.
    assert.throws(() => sealPiece(newPiece(), "rel-1", "witness", prod), /is not set/);
    assert.ok(isSealed(sealPiece(newPiece(), "rel-1", "witness", { NODE_ENV: "development" })));
  });
});
