/**
 * Postgres persistence against a real database.
 *
 * Needs TEST_DATABASE_URL (CI starts a Postgres service; locally, any empty
 * database you can drop tables in). Skipped without it. Each test starts from
 * an empty schema.
 */
import { after, afterEach, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import * as flows from "@/lib/auth/flows";
import { authStore } from "@/lib/auth/store";
import { buildNewAccount, buildRecoveryKit, loginProof } from "@/lib/crypto/account";
import { resetVaultsForTesting, vaultFor } from "@/lib/state/mockDatabase";
import { alreadySent, record as recordEmail, resetOutbox } from "@/lib/email/outbox";
import { resetLedger } from "@/lib/billing/ledger";
import { ensureBillingAccount, resetBillingAccounts } from "@/lib/billing/accounts";
import { databaseReachable, startPostgresPersistence, type PostgresPersistence } from "@/lib/persistence/postgres";
import { MIGRATIONS, migrate } from "@/lib/persistence/migrations";
import { requestPersist } from "@/lib/persistence/signal";
import { quietConsole } from "./harness";

const URL = process.env.TEST_DATABASE_URL;
const PASSWORD = "Mango-River-Lamp-42";
const quiet = { log: () => {}, handleSignals: false, intervalMs: 60_000 };

function resetMemory() {
  authStore.resetForTesting();
  resetVaultsForTesting();
  resetOutbox();
  resetLedger();
  resetBillingAccounts();
}

async function signUp(email: string) {
  authStore.captureCodesForTesting = true;
  const started = await flows.startSignup(email);
  assert.ok(started.ok);
  const verified = flows.verifySignupCode({ email, code: authStore.lastCodesForTesting.get(email)! });
  assert.ok(verified.ok);
  const account = await buildNewAccount(PASSWORD);
  const kit = await buildRecoveryKit(account.vaultKeyBytes);
  const done = await flows.completeSignup({
    signupTicket: verified.data.signupTicket,
    name: "Meera",
    ...account.send,
    recovery: kit.send,
  });
  assert.ok(done.ok);
  return authStore.usersByEmail.get(email)!;
}

describe("postgres persistence", { skip: !URL && "TEST_DATABASE_URL is not set" }, () => {
  const admin = new Pool({ connectionString: URL });
  let running: PostgresPersistence | undefined;
  let restore: () => void;

  beforeEach(async () => {
    restore = quietConsole();
    resetMemory();
    await admin.query("DROP TABLE IF EXISTS records, schema_migrations");
  });
  afterEach(async () => {
    await running?.stop();
    running = undefined;
    restore();
  });
  after(() => admin.end());

  test("migrations run once, and again changes nothing", async () => {
    const client = await admin.connect();
    try {
      assert.deepEqual(await migrate(client), MIGRATIONS.map((m) => m.id));
      assert.deepEqual(await migrate(client), []);
    } finally {
      client.release();
    }
  });

  test("SIGTERM writes the last change before the process exits", async () => {
    // The server's stop path: no backstop write is due, so only the signal
    // handler can save the note. (Next's own handler, which used to exit
    // first, is off in the image via NEXT_MANUAL_SIG_HANDLE; the compose
    // stack check in docs/deploy.md §7 covers that end to end.)
    const child = spawn(
      process.execPath,
      ["--require", "./tests/unit/setup.cjs", path.join("tests", "unit", "fixtures", "sigterm-child.ts")],
      { env: { ...process.env, TEST_DATABASE_URL: URL, NEXT_MANUAL_SIG_HANDLE: "true" }, stdio: ["ignore", "pipe", "inherit"] }
    );
    await new Promise<void>((resolve, reject) => {
      child.stdout.on("data", (d: Buffer) => d.toString().includes("ready") && resolve());
      child.on("exit", (code) => reject(new Error(`child exited early with ${code}`)));
    });
    const exited = new Promise<number | null>((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    assert.equal(await exited, 0);
    const { rows } = await admin.query(
      "SELECT value->'vaultItems'->0->>'id' AS id FROM records WHERE store = 'vault' AND key = 'user-sigterm'"
    );
    assert.equal(rows[0]?.id, "note-sigterm");
  });

  test("an account and its notes survive a restart, and the Owner can sign in again", async () => {
    running = await startPostgresPersistence(URL!, quiet);
    const userId = await signUp("meera@example.com");

    // A note as the app sends it: ciphertext of a body the server never sees.
    const key = await webcrypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt"]);
    const iv = webcrypto.getRandomValues(new Uint8Array(12));
    const body = "HDFC account 50100-SECRET-BODY";
    const ct = new Uint8Array(await webcrypto.subtle.encrypt({ name: "AES-GCM", iv }, key, new TextEncoder().encode(body)));
    const hex = (b: Uint8Array) => Buffer.from(b).toString("hex");
    vaultFor(userId).addVaultItem({
      id: "note-1",
      title: "Bank",
      subcategoryId: "banks.accounts",
      mimeType: "text/plain",
      ciphertextHex: hex(ct),
      ivHex: hex(iv),
      createdAt: "t",
      updatedAt: "t",
      assignedBeneficiaryIds: [],
    } as never);
    assert.ok((await running.flush()) > 0);

    // The database holds ciphertext, never the body or the password.
    const raw = JSON.stringify((await admin.query("SELECT value FROM records")).rows);
    assert.ok(!raw.includes("SECRET-BODY"), "a note body reached the database in the clear");
    assert.ok(!raw.includes(PASSWORD), "the password reached the database");

    // Restart: stop, forget everything in memory, start again.
    await running.stop();
    resetMemory();
    running = await startPostgresPersistence(URL!, quiet);

    assert.equal(authStore.userByEmail("meera@example.com")?.id, userId);
    assert.equal(vaultFor(userId).getVaultItems()[0]?.ciphertextHex, hex(ct));
    const kdf = flows.prelogin("meera@example.com");
    assert.ok(kdf.ok);
    const login = await flows.login({ email: "meera@example.com", authKeyHex: (await loginProof(PASSWORD, kdf.data)).authKeyHex });
    assert.ok(login.ok, "signing in after a restart");
  });

  test("a sent email stays sent across a restart, so nothing is mailed twice", async () => {
    running = await startPostgresPersistence(URL!, quiet);
    recordEmail({ idempotencyKey: "release:user-1:ben-1", to: "x", subject: "s", driver: "console", status: "sent", at: "t" });
    await running.flush();
    await running.stop();
    resetMemory();
    running = await startPostgresPersistence(URL!, quiet);
    assert.ok(alreadySent("release:user-1:ben-1"));
  });

  test("a record removed in memory is removed from the database", async () => {
    running = await startPostgresPersistence(URL!, quiet);
    authStore.socialNonces.set("nonce-1", Date.now() + 60_000);
    await running.flush();
    const count = async () =>
      Number((await admin.query("SELECT count(*) FROM records WHERE store = 'auth.socialNonces'")).rows[0].count);
    assert.equal(await count(), 1);
    authStore.socialNonces.delete("nonce-1");
    assert.equal(await running.flush(), 1);
    assert.equal(await count(), 0);
  });

  test("a change is written soon after an API answer, without waiting for the timer", async () => {
    running = await startPostgresPersistence(URL!, quiet);
    authStore.recoveryFailures.set("user-9", 1);
    requestPersist();
    for (let i = 0; i < 50; i++) {
      const { rows } = await admin.query("SELECT 1 FROM records WHERE store = 'auth.recoveryFailures'");
      if (rows.length) return;
      await new Promise((r) => setTimeout(r, 20));
    }
    assert.fail("requestPersist did not write within a second");
  });

  test("deploy/delete-account.sql removes one account, everything in it, and nothing else", async () => {
    const remove = async (email: string) => {
      const c = await admin.connect();
      try {
        await c.query("SELECT set_config('legacrypt.email', $1, false)", [email]);
        await c.query(readFileSync(path.join(__dirname, "../../deploy/delete-account.sql"), "utf8"));
      } finally {
        c.release();
      }
    };
    running = await startPostgresPersistence(URL!, quiet);
    const gone = await signUp("meera@example.com");
    const stays = await signUp("other@example.com");
    authStore.users.get(stays)!.name = "Asha";
    const base = { linkId: "link-0000000000000000", createdAt: "2026-01-01T00:00:00Z" };
    vaultFor(gone).addWitness({ id: "wit-1", name: "Ravi", email: "Ravi@example.com", ...base });
    vaultFor(stays).addWitness({ id: "wit-2", name: "Tara", email: "tara@example.com", ...base });
    authStore.devices.set("dev-1", { id: "dev-1", userId: gone, name: "Meera's phone" } as never);
    authStore.pushTokens.set("dev-1", { token: "tok-meera", platform: "android", updatedAt: "t" });
    authStore.loginFailures.set("meera@example.com", { count: 1, windowStart: 0 });
    const mail = (key: string, to: string, subject: string) =>
      recordEmail({ idempotencyKey: key, to, subject, driver: "console", status: "sent", at: "t" });
    mail("check-on-owner:c:wit-1", "Ravi@example.com", "We have not heard from you");
    mail("check-on-owner:c:wit-9", "removed@example.com", "We have not heard from Meera");
    mail("check-on-owner:c:wit-2", "tara@example.com", "We have not heard from Asha");
    const billing = ensureBillingAccount(gone);
    billing.providerSubscriptionId = "sub_1";
    await running.stop();

    const everything = async () => (await admin.query("SELECT store, key, value::text AS value FROM records ORDER BY store, key")).rows;
    const before = await everything();
    await assert.rejects(remove("nobody@example.com"), /No account has the address/);
    await assert.rejects(remove("meera@example.com"), /running plan/);
    assert.deepEqual(await everything(), before, "a refusal changes nothing");
    await admin.query(
      "UPDATE records SET value = value || '{\"subscriptionEndedAt\": \"2026-01-01T00:00:00Z\"}' WHERE store = 'billing.account' AND key = $1",
      [gone]
    );

    await remove(" Meera@Example.com ");
    const raw = JSON.stringify(await everything());
    for (const trace of [gone, "meera@", "Meera", "Ravi", "ravi@", "removed@", "tok-meera", "dev-1"]) {
      assert.ok(!raw.includes(trace), `"${trace}" is still in the database`);
    }

    // The server starts on what is left, and the other Owner has lost nothing.
    resetMemory();
    running = await startPostgresPersistence(URL!, quiet);
    assert.equal(authStore.userByEmail("meera@example.com"), undefined);
    assert.equal(authStore.userByEmail("other@example.com")?.id, stays);
    assert.equal(vaultFor(stays).getWitnesses()[0]?.email, "tara@example.com");
    assert.ok(alreadySent("check-on-owner:c:wit-1"), "a sent email is still known to be sent");
    // The record of emails kept its numbering, so a new entry replaces none.
    const count = async () => Number((await admin.query("SELECT count(*) FROM records WHERE store = 'outbox.entry'")).rows[0].count);
    const n = await count();
    mail("ladder:new", "other@example.com", "Hello");
    await running.flush();
    assert.equal(await count(), n + 1);
  });

  test("a second server on the same database refuses to start", async () => {
    running = await startPostgresPersistence(URL!, quiet);
    await assert.rejects(startPostgresPersistence(URL!, quiet), /Another legaCrypt server/);
  });

  test("health: reachable, and not reachable", async () => {
    assert.equal(await databaseReachable(URL!), true);
    assert.equal(await databaseReachable("postgres://nobody:wrong@127.0.0.1:1/none", 500), false);
  });
});
