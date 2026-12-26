/**
 * deploy/backup.sh against a real Postgres: what it writes is locked, a
 * mistake with the keys never writes a readable copy, and a restore puts
 * everything back or changes nothing. Needs TEST_DATABASE_URL, pg_dump and
 * age (CI installs it); docker compose only adds the containers around it.
 */
import { after, before, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { Client } from "pg";

const URL_ = process.env.TEST_DATABASE_URL;
const missing = !URL_ ? "TEST_DATABASE_URL is not set" : ["age", "pg_dump"].find((tool) => spawnSync(tool, ["--version"]).error);
const SCRIPT = path.join(__dirname, "..", "..", "deploy", "backup.sh");
const DB = "legacrypt_backup_test";

describe("encrypted backups", { skip: missing ? `needs ${missing}` : false }, () => {
  let admin: Client;
  let db: Client;
  let dir: string;
  let env: NodeJS.ProcessEnv;
  let privateKey: string;
  let publicKey: string;

  const newKey = () => {
    const file = spawnSync("age-keygen", { encoding: "utf8" }).stdout;
    return { file, privateKey: file.match(/AGE-SECRET-KEY-1\w+/)![0], publicKey: file.match(/age1\w+/)![0] };
  };
  const run = (args: string[], { extra = {}, input = "" }: { extra?: Record<string, string>; input?: string } = {}) => {
    const r = spawnSync("bash", [SCRIPT, ...args], { env: { ...env, ...extra } as NodeJS.ProcessEnv, input, encoding: "utf8" });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const names = async () => (await db.query("SELECT value->>'name' AS n FROM records ORDER BY key")).rows.map((r) => r.n);

  before(async () => {
    admin = new Client({ connectionString: URL_ });
    await admin.connect();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.query(`CREATE DATABASE ${DB}`);
    const url = new URL(URL_!);
    env = {
      ...process.env,
      PGHOST: url.hostname,
      PGPORT: url.port || "5432",
      PGUSER: decodeURIComponent(url.username),
      PGPASSWORD: decodeURIComponent(url.password),
      PGDATABASE: DB,
    };
    url.pathname = `/${DB}`;
    db = new Client({ connectionString: url.href });
    await db.connect();
    ({ privateKey, publicKey } = newKey());
  });
  after(async () => {
    await db.end();
    await admin.query(`DROP DATABASE IF EXISTS ${DB}`);
    await admin.end();
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    if (dir) rmSync(dir, { recursive: true, force: true });
    dir = mkdtempSync(path.join(tmpdir(), "legacrypt-backup-"));
    Object.assign(env, { BACKUP_DIR: dir, BACKUP_PUBLIC_KEY: publicKey });
    await db.query("DROP TABLE IF EXISTS records");
    await db.query("CREATE TABLE records (store text, key text, value jsonb, PRIMARY KEY (store, key))");
    await db.query(`INSERT INTO records VALUES ('auth.users', '"u1"', '{"name":"Meera-PLAINTEXT-MARK"}'), ('auth.users', '"u2"', '{"name":"मीरा 👩‍👩‍👧"}')`);
  });

  test("a backup is locked, and only the private key opens it", async () => {
    const made = run(["now"]);
    assert.equal(made.code, 0, made.out);
    const files = readdirSync(dir);
    assert.equal(files.length, 1);
    assert.match(files[0], /^legacrypt-.*\.dump\.age$/);
    const bytes = readFileSync(path.join(dir, files[0]));
    assert.ok(bytes.toString("latin1").startsWith("age-encryption.org/v1\n"));
    for (const mark of ["PLAINTEXT-MARK", "PGDMP", "records"]) assert.ok(!bytes.includes(mark), mark);

    // Later changes are undone, and the whole key file may be pasted.
    await db.query(`DELETE FROM records WHERE key = '"u1"'`);
    await db.query(`INSERT INTO records VALUES ('auth.users', '"u3"', '{"name":"later"}')`);
    const back = run(["restore", files[0]], { input: `# created: today\n# public key: ${publicKey}\n${privateKey}\n` });
    assert.equal(back.code, 0, back.out);
    assert.ok(!back.out.includes(privateKey));
    assert.deepEqual(await names(), ["Meera-PLAINTEXT-MARK", "मीरा 👩‍👩‍👧"]);
  });

  test("a wrong key, a damaged file, or no key changes nothing", async () => {
    run(["now"]);
    const [file] = readdirSync(dir);
    await db.query(`INSERT INTO records VALUES ('auth.users', '"u3"', '{"name":"today"}')`);
    const bytes = readFileSync(path.join(dir, file));
    writeFileSync(path.join(dir, "cut.dump.age"), bytes.subarray(0, bytes.length - 20));
    for (const [name, input] of [[file, newKey().file], [file, "my password"], [file, ""], ["cut.dump.age", privateKey], ["none.dump.age", privateKey]]) {
      const r = run(["restore", name], { input });
      assert.notEqual(r.code, 0, name);
      assert.match(r.out, /FAILED/);
      assert.equal((await names()).length, 3, `${name}: ${r.out}`);
    }
  });

  test("without a usable public key it stops with an error and writes nothing, in every mode", () => {
    for (const [key, why] of [["", /not set/], ["age1notakey", /not a public key/], [privateKey, /PRIVATE key/], ["-o /tmp/x", /not a public key/]] as const) {
      for (const args of [["now"], []]) {
        const r = run(args, { extra: { BACKUP_PUBLIC_KEY: key } });
        assert.equal(r.code, 1, r.out);
        assert.match(r.out, why);
        assert.ok(!r.out.includes(privateKey), "the private key is not repeated in the log");
        assert.deepEqual(readdirSync(dir), []);
      }
    }
  });

  test("a failed backup leaves no file behind and keeps the old ones; a good one clears them", () => {
    const old = path.join(dir, "legacrypt-2020-01-01T000000Z.dump.age");
    writeFileSync(old, "x");
    utimesSync(old, 1, 1);
    const failed = run(["now"], { extra: { PGDATABASE: "no_such_database" } });
    assert.notEqual(failed.code, 0);
    assert.match(failed.out, /FAILED/);
    assert.deepEqual(readdirSync(dir), [path.basename(old)]);
    assert.equal(run(["now"]).code, 0);
    assert.equal(readdirSync(dir).length, 1);
    assert.notEqual(readdirSync(dir)[0], path.basename(old));
  });
});
