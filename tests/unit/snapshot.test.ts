import { afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { authStore } from "@/lib/auth/store";
import { MockZeroKnowledgeDatabase, vaultFor, resetVaultsForTesting, allVaults, type VaultSnapshot } from "@/lib/state/mockDatabase";
import { listOutbox, record as recordEmail, resetOutbox, alreadySent } from "@/lib/email/outbox";
import { ensureBillingAccount, getBillingAccount, resetBillingAccounts } from "@/lib/billing/accounts";
import { alreadyApplied, listLedger, record as recordLedger, resetLedger } from "@/lib/billing/ledger";
import {
  SNAPSHOT_FORMAT,
  loadSnapshotFile,
  restoreSnapshot,
  saveSnapshotFile,
  startFilePersistence,
  takeSnapshot,
} from "@/lib/persistence/snapshot";

let dir: string;
beforeEach(() => {
  authStore.resetForTesting();
  resetVaultsForTesting();
  resetOutbox();
  resetLedger();
  dir = mkdtempSync(path.join(tmpdir(), "legacrypt-data-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

/** A little of everything a real store holds. */
function populate() {
  authStore.users.set("user-1", {
    id: "user-1",
    name: "Meera",
    email: "meera@example.com",
    emailVerifiedAt: "2026-10-24T00:00:00.000Z",
    kdf: { algorithm: "argon2id", saltHex: "ab".repeat(16), iterations: 2, memoryKiB: 65536, parallelism: 1 },
    authHash: "hash",
    wrappedVaultKey: { ivHex: "00", ciphertextHex: "11" },
    recovery: null,
    createdAt: "2026-10-24T00:00:00.000Z",
  } as never);
  authStore.usersByEmail.set("meera@example.com", "user-1");
  authStore.socialNonces.set("nonce-1", 123);
  authStore.recoveryFailures.set("user-1", 2);
  authStore.pushTokens.set("dev-1", { token: "a1b2c3d4e5f6a1b2", platform: "ios", updatedAt: "now" });
  authStore.lastCodesForTesting.set("meera@example.com", "123456");

  const vault = vaultFor("user-1");
  vault.addVaultItem({
    id: "note-1",
    title: "SBI nomination",
    subcategoryId: "banks.nominees",
    mimeType: "text/plain",
    ciphertextHex: "ab",
    ivHex: "cd",
    createdAt: "t",
    updatedAt: "t",
    assignedBeneficiaryIds: [],
  });
  vault.updateSettings({ checkInCycleDays: 180 });
  vault.simulatedElapsedDays = 42;

  recordEmail({ idempotencyKey: "k1", to: "meera@example.com", subject: "S", driver: "console", status: "sent", at: "t" });
  recordLedger({ eventId: "evt_1", type: "subscription.charged", outcome: "applied", at: "t" });
}

describe("a snapshot", () => {
  test("holds every store, and restores it exactly", () => {
    populate();
    const snap = JSON.parse(JSON.stringify(takeSnapshot(new Date("2026-10-24T12:00:00Z"))));
    assert.equal(snap.format, SNAPSHOT_FORMAT);
    assert.equal(snap.savedAt, "2026-10-24T12:00:00.000Z");

    authStore.resetForTesting();
    resetVaultsForTesting();
    resetOutbox();
    resetLedger();
    restoreSnapshot(snap);

    assert.equal(authStore.users.get("user-1")?.name, "Meera");
    assert.equal(authStore.usersByEmail.get("meera@example.com"), "user-1");
    assert.equal(authStore.socialNonces.get("nonce-1"), 123);
    assert.equal(authStore.recoveryFailures.get("user-1"), 2);
    assert.equal(authStore.pushTokens.get("dev-1")?.platform, "ios");
    assert.equal(authStore.lastCodesForTesting.size, 0, "test-only captures are not saved");

    const vault = vaultFor("user-1");
    assert.equal(vault.getVaultItem("note-1")?.title, "SBI nomination");
    assert.equal(vault.getSettings().checkInCycleDays, 180);
    assert.equal(vault.simulatedElapsedDays, 42);
    assert.ok(vault.getAuditLogs().length >= 2);

    assert.equal(listOutbox().length, 1);
    assert.ok(alreadySent("k1"), "a sent email stays sent: no duplicate after a restart");
    assert.equal(listLedger().length, 1);
    assert.ok(alreadyApplied("evt_1"), "a payment stays applied: no double credit after a restart");
  });

  test("keeps who has paid, and reads a file written before billing was linked to accounts", () => {
    resetBillingAccounts();
    const account = ensureBillingAccount("user-1");
    account.state = "preserved";
    account.cancelPending = true;
    const snap = JSON.parse(JSON.stringify(takeSnapshot()));
    resetBillingAccounts();
    restoreSnapshot(snap);
    assert.deepEqual(getBillingAccount("user-1"), JSON.parse(JSON.stringify(account)));

    delete snap.billing;
    restoreSnapshot(snap);
    assert.equal(getBillingAccount("user-1"), undefined);
  });

  test("replaces what was in memory, and a missing map is left empty", () => {
    populate();
    const snap = takeSnapshot();
    vaultFor("user-2");
    authStore.users.set("user-2", {} as never);
    restoreSnapshot({ ...snap, auth: { ...snap.auth, socialNonces: undefined } as never });
    assert.equal(authStore.users.has("user-2"), false);
    assert.deepEqual(allVaults().map((v) => v.userId), ["user-1"]);
    assert.equal(authStore.socialNonces.size, 0);
  });

  test("refuses a file that is not ours, or from another version", () => {
    assert.throws(() => restoreSnapshot({ format: "something-else" } as never), /not a legaCrypt data file/);
    assert.throws(() => restoreSnapshot({ ...takeSnapshot(), version: 99 }), /version 99; this build reads version 1/);
  });
});

describe("the data file", () => {
  test("is written atomically, owner-only, and read back", () => {
    populate();
    const file = path.join(dir, "nested", "db.json");
    saveSnapshotFile(file);
    assert.equal(statSync(file).mode & 0o777, 0o600);
    assert.equal(existsSync(`${file}.${process.pid}.tmp`), false);
    assert.equal(loadSnapshotFile(file).auth.users[0][0], "user-1");
  });

  test("loads at start, and saves only when something changed", () => {
    populate();
    const file = path.join(dir, "db.json");
    saveSnapshotFile(file);
    authStore.resetForTesting();
    resetVaultsForTesting();

    const lines: string[] = [];
    const p = startFilePersistence(file, { intervalMs: 60_000, log: (l) => void lines.push(l) });
    try {
      assert.match(lines[0], /loaded .*db\.json: 1 account$/);
      assert.equal(vaultFor("user-1").getVaultItem("note-1")?.title, "SBI nomination");
      assert.equal(p.flush(), false, "nothing changed");

      vaultFor("user-1").simulatedElapsedDays = 100;
      assert.equal(p.flush(), true);
      assert.equal(JSON.parse(readFileSync(file, "utf8")).vaults[0].vault.simulatedElapsedDays, 100);
      assert.equal(p.flush(), false);
    } finally {
      p.stop();
    }
  });

  test("a file that does not exist yet is created on the first change", () => {
    const file = path.join(dir, "new.json");
    const lines: string[] = [];
    const p = startFilePersistence(file, { intervalMs: 60_000, log: (l) => void lines.push(l) });
    try {
      assert.match(lines[0], /does not exist yet/);
      assert.equal(p.flush(), false);
      assert.equal(existsSync(file), false);
      vaultFor("user-9");
      assert.equal(p.flush(), true);
      assert.equal(loadSnapshotFile(file).vaults[0].userId, "user-9");
    } finally {
      p.stop();
    }
  });

  test("a damaged file stops the start rather than starting empty", () => {
    const file = path.join(dir, "bad.json");
    writeFileSync(file, "{ not json");
    assert.throws(() => startFilePersistence(file, { log: () => {} }));
  });

  test("SIGTERM saves what changed since the last save, then exits", async () => {
    const file = path.join(dir, "stop.json");
    // A server: starts persisting, makes a change, says so, then idles.
    const server = `
      const { startFilePersistence } = require("./lib/persistence/snapshot");
      const { vaultFor } = require("./lib/state/mockDatabase");
      startFilePersistence(process.argv[1], { intervalMs: 60_000, log: () => {} });
      vaultFor("user-sigterm");
      console.log("ready");
      setInterval(() => {}, 1000);
    `;
    const child = spawn(process.execPath, ["--require", "./tests/unit/setup.cjs", "-e", server, file], {
      cwd: process.cwd(),
      stdio: ["ignore", "pipe", "inherit"],
    });
    await new Promise<void>((resolve, reject) => {
      child.on("error", reject);
      child.stdout!.on("data", (d: Buffer) => d.toString().includes("ready") && resolve());
    });
    assert.equal(existsSync(file), false, "nothing saved before the signal");
    const code = await new Promise<number | null>((resolve) => {
      child.on("exit", resolve);
      child.kill("SIGTERM");
    });
    assert.equal(code, 0);
    assert.deepEqual(loadSnapshotFile(file).vaults.map((v) => v.userId), ["user-sigterm"]);
  });
});

describe("data saved before the rename to Witness", () => {
  test("loads its Trusted Friends as Witnesses, and drops the old on/off setting", () => {
    const vault = vaultFor("user-1");
    vault.addWitness({ id: "tf-1", name: "Anil", email: "anil@example.com", linkId: "link-anil", createdAt: "2026-10-24T00:00:00.000Z" });
    // Rewrite the snapshot the way the old code wrote it.
    const { witnesses, settings, ...rest } = vault.toSnapshot();
    const old = { ...rest, trustedFriends: witnesses, settings: { ...settings, trustedFriendsEnabled: false } };

    const loaded = MockZeroKnowledgeDatabase.fromSnapshot(old as unknown as VaultSnapshot);
    assert.deepEqual(loaded.getWitnesses().map((w) => w.email), ["anil@example.com"]);
    assert.equal("trustedFriendsEnabled" in loaded.getSettings(), false);
  });

  test("a vault with neither list loads with no Witnesses", () => {
    const snap: Partial<VaultSnapshot> = vaultFor("user-2").toSnapshot();
    delete snap.witnesses;
    const loaded = MockZeroKnowledgeDatabase.fromSnapshot(snap as VaultSnapshot);
    assert.deepEqual(loaded.getWitnesses(), []);
  });
});

describe("data saved before the handover code", () => {
  /** A vault as the RSA-envelope design saved it. */
  function legacySnapshot(): VaultSnapshot {
    const snap = vaultFor("user-legacy").toSnapshot();
    return {
      ...snap,
      vaultItems: [
        {
          id: "note-1",
          titleCiphertextHex: "aa",
          titleIvHex: "bb",
          subcategoryId: "banks.nominees",
          mimeType: "text/plain",
          ciphertextHex: "cc",
          ivHex: "dd",
          createdAt: "t",
          updatedAt: "t",
          assignedBeneficiaryIds: ["ben-1"],
          encryptedChestKeyHex: "ee",
        } as VaultSnapshot["vaultItems"][number],
      ],
      beneficiaries: [
        {
          id: "ben-1",
          name: "Ravi",
          relationship: "Son",
          email: "ravi@example.com",
          publicKeyPem: "-----BEGIN PUBLIC KEY-----",
          privateKeyPem: "-----BEGIN PRIVATE KEY-----",
          status: "Active",
          createdAt: "t",
        } as unknown as VaultSnapshot["beneficiaries"][number],
      ],
      witnesses: [
        { id: "wit-1", name: "Priya", email: "priya@example.com", status: "Accepted", inviteToken: "invite-1", acceptedAt: "t", createdAt: "t" } as unknown as VaultSnapshot["witnesses"][number],
      ],
      settings: { ...snap.settings, witnessesEnabled: true } as VaultSnapshot["settings"],
    };
  }

  test("drops every RSA key, invite token and chest key, and gives each person a link id", () => {
    const loaded = MockZeroKnowledgeDatabase.fromSnapshot(legacySnapshot());
    const saved = JSON.stringify(loaded.toSnapshot());
    for (const gone of ["PRIVATE KEY", "PUBLIC KEY", "invite-1", "encryptedChestKeyHex", "witnessesEnabled", "acceptedAt"]) {
      assert.ok(!saved.includes(gone), `${gone} survived the load`);
    }
    for (const person of [...loaded.getBeneficiaries(), ...loaded.getWitnesses()]) {
      assert.match(person.linkId, /^[A-Za-z0-9_-]{32}$/);
      assert.equal(person.sentAt, undefined, "the Owner still has to send the new email");
    }
    assert.equal(loaded.getHandover(), null, "the phone makes the code on its next visit");
    assert.deepEqual(loaded.getVaultItems()[0].assignedBeneficiaryIds, ["ben-1"]);
  });

  test("a link id already saved is kept", () => {
    const snap = legacySnapshot();
    (snap.witnesses[0] as { linkId?: string }).linkId = "kept-link";
    assert.equal(MockZeroKnowledgeDatabase.fromSnapshot(snap).getWitnesses()[0].linkId, "kept-link");
  });
});
