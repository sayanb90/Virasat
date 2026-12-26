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
import { recordAttempt, recordReport } from "@/lib/contact/log";
import { ensureBillingAccount, resetBillingAccounts } from "@/lib/billing/accounts";
import { databaseReachable, startPostgresPersistence, type PostgresPersistence } from "@/lib/persistence/postgres";
import { MIGRATIONS, migrate } from "@/lib/persistence/migrations";
import { requestPersist } from "@/lib/persistence/signal";
import { GET as health } from "@/app/api/health/route";
import { databaseLink } from "./fixtures/database-link";
import { quietConsole, serveApiInProcess } from "./harness";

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
    authStore.codeCounts.set("emails|recover:meera@example.com", { count: 1, windowStart: 0 });
    for (const [ownerId, id] of [[gone, "wit-1"], [stays, "wit-2"]]) {
      recordAttempt({ role: "witness", id, ownerId, channel: "email", key: `check-on-owner:c:${id}`, provider: "console", messageId: `m-${id}`, outcome: "accepted" });
      recordReport({ id: `r-${id}`, messageId: `m-${id}`, email: "x@example.com", result: "delivered", at: new Date(0) });
    }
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

describe("records Postgres does not take as they are", { skip: !URL && "TEST_DATABASE_URL not set" }, () => {
  const admin = new Pool({ connectionString: URL });
  let running: PostgresPersistence | undefined;
  let restore: () => void;
  let lines: string[];
  let now = 0;
  const start = async () =>
    (running = await startPostgresPersistence(URL!, { ...quiet, log: (l) => lines.push(l), clock: () => now }));
  const restart = async () => {
    await running!.stop();
    resetMemory();
    await start();
  };
  const has = async (store: string, key: string) =>
    (await admin.query("SELECT 1 FROM records WHERE store = $1 AND key = $2", [store, key])).rows.length === 1;
  /** A record Postgres really refuses: nested deeper than it reads. */
  const unwritable = () => {
    let deep: unknown = "HDFC-SECRET";
    for (let i = 0; i < 6000; i++) deep = [deep];
    return deep;
  };
  const note = (id: string, extra: object = {}) =>
    ({ id, subcategoryId: "banks.accounts", mimeType: "text/plain", ciphertextHex: "ab", ivHex: "cd", createdAt: "t", updatedAt: "t", assignedBeneficiaryIds: [], ...extra }) as never;

  beforeEach(async () => {
    restore = quietConsole();
    resetMemory();
    lines = [];
    now = 1_000;
    await admin.query("DROP TABLE IF EXISTS records, schema_migrations");
  });
  afterEach(async () => {
    resetMemory();
    await running?.stop().catch(() => {});
    running = undefined;
    restore();
  });
  after(() => admin.end());

  test("a name or key with any character at all is saved and comes back exactly, and holds nobody up", async () => {
    await start();
    // Every 16-bit unit there is, halves of characters included.
    const all = Array.from({ length: 0x10000 }, (_, u) => String.fromCharCode(u)).join(" ");
    const odd = ["\u0000", "\ud83d", "\udc00", "\uFFFF", "\uFFFF0000", "\u0000\uFFFF\ud83d\ud83d", 'a"\\u0000'];
    const userId = await signUp("meera@example.com");
    authStore.users.get(userId)!.name = all;
    for (const k of odd) {
      recordEmail({ idempotencyKey: `k${k}`, to: k, subject: k, driver: "console", status: "sent", at: "t" });
      authStore.loginFailures.set(k, { count: 1, windowStart: 2 });
    }
    const other = await signUp("arjun@example.com");
    assert.ok((await running!.flush()) > 0);
    assert.ok(await has("auth.users", JSON.stringify(other)));

    await restart();
    assert.equal(authStore.users.get(userId)!.name, all);
    for (const k of odd) {
      assert.ok(alreadySent(`k${k}`), JSON.stringify(k));
      assert.equal(authStore.loginFailures.get(k)?.count, 1, JSON.stringify(k));
    }
    assert.equal(await running!.flush(), 0, "nothing is written again after a restart");
    // SQL over the whole table still works (deploy/*.sql), odd rows and all.
    await admin.query("SELECT value->>'name', key::jsonb FROM records WHERE store LIKE 'auth.%'");
  });

  test("rows saved by an earlier version load unchanged, whatever they hold", async () => {
    const client = await admin.connect();
    await client.query("CREATE TABLE schema_migrations (id text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())");
    await client.query(MIGRATIONS[0].sql);
    await client.query("INSERT INTO schema_migrations (id) VALUES ($1)", [MIGRATIONS[0].id]);
    const put = (store: string, key: string, value: unknown) =>
      client.query("INSERT INTO records (store, key, value) VALUES ($1, $2, $3::jsonb)", [store, key, JSON.stringify(value)]);
    await put("auth.users", '"u1"', { id: "u1", name: "Meera \uFFFF0041 👩‍👩‍👧", email: "m@example.com" });
    await put("auth.usersByEmail", '"m@example.com"', "u1");
    await put("outbox.seen", "k\uFFFFd83d", true);
    // How the earlier version spelled a key it could store: as a JSON escape.
    await put("auth.recoveryFailures", JSON.stringify("x\u0000y"), 3);
    client.release();

    await start();
    assert.equal(authStore.userByEmail("m@example.com")!.name, "Meera \uFFFF0041 👩‍👩‍👧");
    assert.ok(alreadySent("k\uFFFFd83d"));
    assert.equal(authStore.recoveryFailures.get("x\u0000y"), 3);
    authStore.recoveryFailures.delete("x\u0000y");
    await running!.flush();
    await restart();
    assert.equal(authStore.recoveryFailures.size, 0, "deleted under its old spelling");
    assert.equal(authStore.userByEmail("m@example.com")!.name, "Meera \uFFFF0041 👩‍👩‍👧");
  });

  test("one record that cannot be saved holds up nothing else, and is saved once it can be", async () => {
    await start();
    const userId = await signUp("meera@example.com");
    vaultFor(userId).addVaultItem(note("n1"));
    await running!.flush();

    vaultFor(userId).addVaultItem(note("private-id", { assignedBeneficiaryIds: unwritable() }));
    const arjun = await signUp("arjun@example.com");
    vaultFor(arjun).addVaultItem(note("n2"));
    assert.ok((await running!.flush()) > 0);
    assert.ok(await has("vault", arjun));
    const saved = (await admin.query("SELECT value->'vaultItems' AS items FROM records WHERE store = 'vault' AND key = $1", [userId])).rows[0].items;
    assert.deepEqual(saved.map((x: { id: string }) => x.id), ["n1"], "the last good copy stays");

    // The log names the store and a hash, never the key or the content.
    const line = lines.find((l) => l.includes("could not save"))!;
    assert.match(line, /could not save vault #[0-9a-f]{12} \(\w+\)/);
    for (const secret of [userId, "SECRET", "private-id", "meera"]) assert.ok(!lines.join().includes(secret), secret);

    // Later changes are still one ordinary write, and the odd one is not tried each time.
    authStore.recoveryFailures.set("u", 1);
    assert.equal(await running!.flush(), 1);
    assert.equal(lines.filter((l) => l.includes("could not save")).length, 1);
    now += 61_000;
    assert.equal(await running!.flush(), 0);
    assert.equal(lines.filter((l) => l.includes("could not save")).length, 2, "tried again after a minute");

    vaultFor(userId).deleteVaultItem("private-id");
    now += 61_000;
    assert.equal(await running!.flush(), 1);
    await restart();
    assert.deepEqual(vaultFor(userId).getVaultItems().map((x) => x.id), ["n1"]);
  });

  test("a record that cannot become JSON, and a key too long for the index, are set aside the same way", async () => {
    await start();
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    vaultFor("u-loop").addVaultItem(note("x", { assignedBeneficiaryIds: loop }));
    authStore.loginFailures.set(Array.from({ length: 9_000 }, (_, i) => String.fromCodePoint(0x4e00 + ((i * 7919) % 20_000))).join(""), { count: 1, windowStart: 1 });
    vaultFor("u-good").addVaultItem(note("y"));
    await running!.flush();
    assert.ok(await has("vault", "u-good"));
    assert.equal(lines.filter((l) => l.includes("could not save")).length, 2);
  });

  test("a sign-in is saved whole or not at all, and the Owner's notes do not wait for it", async () => {
    await start();
    const userId = await signUp("meera@example.com");
    const token = (hash: string, usedAt: number | null, extra: object = {}) =>
      authStore.refreshTokens.set(hash, { hash, family: "f", userId, deviceId: "d", expiresAt: 9, usedAt, ...extra });
    token("old", null);
    await running!.flush();

    // The old token is exchanged for a new one that cannot be saved.
    token("old", 5, { replacedBy: "new" });
    token("new", null, { bad: unwritable() });
    vaultFor(userId).addVaultItem(note("n1"));
    await running!.flush();
    assert.ok(await has("vault", userId));
    const old = () => admin.query("SELECT value->>'usedAt' AS used FROM records WHERE key = '\"old\"'").then((r) => r.rows[0].used);
    assert.equal(await old(), null, "not marked used without its successor");

    token("new", null);
    now += 61_000;
    await running!.flush();
    assert.equal(await old(), "5");
    assert.ok(await has("auth.refreshTokens", '"new"'));
  });

  test("a gap in a numbered list is closed after a restart, and no entry is lost", async () => {
    await start();
    const email = (n: number) => ({ idempotencyKey: `k${n}`, to: "x", subject: `s${n}`, driver: "console", status: "sent" as const, at: "t" });
    for (const n of [0, 1, 2, 3, 4, 5]) recordEmail(email(n));
    await running!.flush();
    await admin.query("DELETE FROM records WHERE store = 'outbox.entry' AND key IN ('0000000001', '0000000003')");
    await running!.stop();
    resetMemory();
    await start();
    recordEmail(email(6));
    await running!.flush();
    const { rows } = await admin.query("SELECT key, value->>'subject' AS s FROM records WHERE store = 'outbox.entry' ORDER BY key");
    assert.deepEqual(rows.map((r) => r.s), ["s0", "s2", "s4", "s5", "s6"]);
    assert.deepEqual(rows.map((r) => Number(r.key)), [0, 1, 2, 3, 4]);
  });
});

describe("when the database goes away", { skip: !URL && "TEST_DATABASE_URL not set" }, () => {
  const admin = new Pool({ connectionString: URL });
  const realFetch = globalThis.fetch;
  const realUrl = process.env.DATABASE_URL;
  let link: Awaited<ReturnType<typeof databaseLink>>;
  let running: PostgresPersistence | undefined;
  let restore: () => void;
  let lines: string[];
  let now = 0;
  let token = "";
  let userId = "";

  beforeEach(async () => {
    restore = quietConsole();
    resetMemory();
    lines = [];
    now = 1_000;
    await admin.query("DROP TABLE IF EXISTS records, schema_migrations");
    link = await databaseLink(URL!);
    process.env.DATABASE_URL = link.url;
    running = await startPostgresPersistence(link.url, { ...quiet, log: (l) => lines.push(l), clock: () => now });
    serveApiInProcess();
    userId = await signUp("meera@example.com");
    const kdf = flows.prelogin("meera@example.com");
    assert.ok(kdf.ok);
    const login = await flows.login({ email: "meera@example.com", authKeyHex: (await loginProof(PASSWORD, kdf.data)).authKeyHex });
    assert.ok(login.ok);
    const full = flows.verifySessionCode(flows.sessionForToken(login.data.accessToken)!, authStore.lastCodesForTesting.get("meera@example.com"));
    assert.ok(full.ok);
    token = full.data.accessToken;
    await running.flush();
  });
  afterEach(async () => {
    globalThis.fetch = realFetch;
    if (realUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = realUrl;
    link.mend();
    resetMemory();
    await running?.stop().catch(() => {});
    running = undefined;
    link.close();
    restore();
  });
  after(() => admin.end());

  const call = async (method: string, path: string, body?: unknown) => {
    const res = await fetch(path, { method, headers: { Authorization: `Bearer ${token}` }, ...(body ? { body: JSON.stringify(body) } : {}) });
    return { status: res.status, ...(await res.json()) } as { status: number; error?: string; code?: string };
  };
  const note = (id: string, extra: object = {}) => ({ id, subcategoryId: "banks.accounts", ciphertextHex: "ab", ivHex: "cd", titleCiphertextHex: "ab", titleIvHex: "cd", ...extra });
  const notesInDb = async () =>
    ((await admin.query("SELECT value->'vaultItems' AS v FROM records WHERE store = 'vault' AND key = $1", [userId])).rows[0]?.v ?? []).map((x: { id: string }) => x.id);
  const report = async () => {
    const res = await health();
    return { status: res.status, ...(await res.json()) };
  };

  test("a saved answer means the note is in the database, before the answer is given", async () => {
    assert.equal((await call("POST", "/api/vault", note("n1"))).status, 200);
    assert.deepEqual(await notesInDb(), ["n1"]);
    assert.deepEqual(await report(), { status: 200, success: true, database: "up" });
  });

  test("while it is away nobody is told saved, nothing is lost, and it all lands when it is back", async () => {
    link.cut();
    // Told so from the very first try, and nothing changed: the server and the app agree.
    const refused = await call("POST", "/api/vault", note("n1"));
    assert.equal(refused.status, 503);
    assert.equal(refused.code, "not_saved");
    assert.equal(refused.error, "We could not save this just now. Please try again in a few minutes.");
    assert.equal(vaultFor(userId).getVaultItems().length, 0);
    for (const [method, path] of [["POST", "/api/witnesses"], ["PATCH", "/api/settings"], ["PUT", "/api/handover"], ["PUT", "/api/auth/recovery-kit"]]) {
      assert.equal((await call(method, path, { name: "P", email: "p@example.com" })).code, "not_saved", path);
    }
    // Reading still works, and "I am here" counts at once, though it is not called saved.
    assert.equal((await call("GET", "/api/vault")).status, 200);
    vaultFor(userId).simulatedElapsedDays = 100;
    assert.equal((await call("POST", "/api/heartbeat")).code, "not_saved");
    assert.equal(vaultFor(userId).elapsedDays(), 0);
    const checkedIn = vaultFor(userId).cycleId;

    // An hour of trying: the process is alive, the log is not flooded.
    for (let i = 0; i < 60; i++) {
      now += 60_000;
      await assert.rejects(running!.flush());
      await assert.rejects(running!.flush());
    }
    assert.ok(lines.filter((l) => l.includes("write to postgres failed")).length <= 62);

    link.mend();
    assert.ok((await running!.flush()) > 0);
    assert.ok(lines.some((l) => l.includes("writing to postgres again")));
    const { rows } = await admin.query("SELECT value->>'cycleId' AS c FROM records WHERE store = 'vault' AND key = $1", [userId]);
    assert.equal(rows[0].c, checkedIn);
    assert.equal((await call("POST", "/api/vault", note("n1"))).status, 200);
    assert.deepEqual(await notesInDb(), ["n1"]);
  });

  test("health: down at once, and behind after three minutes, for the whole database or for one record", async () => {
    vaultFor(userId).checkIn();
    link.cut();
    await assert.rejects(running!.flush());
    assert.deepEqual(await report(), { status: 503, success: false, database: "down" });
    now += 3 * 60_000 + 1;
    assert.deepEqual(await report(), { status: 503, success: false, database: "down", saving: "behind" });
    link.mend();
    await running!.flush();
    assert.deepEqual(await report(), { status: 200, success: true, database: "up" });

    let deep: unknown = 1;
    for (let i = 0; i < 6000; i++) deep = [deep];
    vaultFor("someone").addVaultItem(note("x", { assignedBeneficiaryIds: deep }) as never);
    await running!.flush();
    assert.equal((await report()).status, 200, "not at once");
    now += 3 * 60_000 + 1;
    await running!.flush();
    assert.deepEqual(await report(), { status: 503, success: false, database: "up", saving: "behind" });
    assert.equal((await call("POST", "/api/vault", note("n1"))).status, 200, "the other Owners go on");
  });

  test("an Owner whose own notes cannot be saved is told so each time, and can put it right", async () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    vaultFor(userId).addVaultItem(note("odd", { assignedBeneficiaryIds: loop }) as never);
    await running!.flush();
    assert.equal((await call("POST", "/api/vault", note("n1"))).code, "not_saved");
    assert.equal((await call("DELETE", "/api/vault?id=odd")).status, 200, "tried again at once, not in a minute");
    assert.deepEqual(await notesInDb(), ["n1"]);
  });

  test("another server that used the database meanwhile is never overwritten", async () => {
    vaultFor(userId).checkIn();
    link.cut();
    await assert.rejects(running!.flush());
    // What a server leaves when it starts (here, in this process, a second
    // one would share the stores). It has stopped again: the lock is free.
    await admin.query(`UPDATE records SET value = '"another run"' WHERE store = 'server'`);
    link.mend();
    vaultFor(userId).addVaultItem(note("late") as never);
    await assert.rejects(running!.flush(), /Restart this one/);
    assert.deepEqual(await notesInDb(), []);
    assert.equal((await call("POST", "/api/vault", note("n1"))).code, "not_saved");
  });

  test("a server with a database it is not writing to is reported", async () => {
    await running!.stop();
    assert.deepEqual(await report(), { status: 503, success: false, database: "up", saving: "behind" });
  });
});
