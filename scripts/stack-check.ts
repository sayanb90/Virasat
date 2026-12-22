/**
 * End-to-end check of a running deploy/docker-compose.yml stack, as a real
 * Owner over HTTPS: sign up with the emailed code, add a note, then sign in
 * again with the emailed code and read the note back.
 *
 * Reads codes from `docker compose logs api`, so the stack must run with
 * EMAIL_DRIVER=console: a local or scratch stack, never production.
 *
 *   node --require ./tests/unit/setup.cjs scripts/stack-check.ts [step]
 *
 *   restart (default)  create, restart the api container, verify
 *   create             create an Owner and a note; remember them
 *   verify             sign in as the remembered Owner and read the note
 *
 * `create`, then a backup, `docker compose down -v`, `up -d`, `restore.sh`,
 * then `verify` tests a restore (docs/deploy.md §7).
 *
 * STACK_URL (default https://localhost) is the stack. For Caddy's local
 * certificate, copy it out and trust it for this run:
 *   docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt /tmp/caddy.crt
 *   NODE_EXTRA_CA_CERTS=/tmp/caddy.crt node --require ...
 */
import { execSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { webcrypto } from "node:crypto";
import { buildNewAccount, buildRecoveryKit, loginProof } from "@/lib/crypto/account";

const API = process.env.STACK_URL ?? "https://localhost";
const DEPLOY = path.join(__dirname, "..", "deploy");
const STATE = path.join(DEPLOY, "backups", ".stack-check.json");
const PASSWORD = "Mango-River-Lamp-42";

type Json = Record<string, unknown>;
interface Remembered {
  email: string;
  noteId: string;
  ciphertextHex: string;
}

async function call(route: string, body?: unknown, token?: string): Promise<Json> {
  const method = body ? "POST" : "GET";
  const res = await fetch(API + route, {
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = (await res.json()) as Json;
  if (!res.ok) throw new Error(`${method} ${route} → ${res.status} ${JSON.stringify(json)}`);
  return json;
}

/** The code in the newest console-driver email to `email`. */
function lastCode(email: string): string {
  const logs = execSync("docker compose logs api --no-log-prefix", { cwd: DEPLOY, encoding: "utf8" });
  const emails = logs.split("──────────── legaCrypt email").filter((b) => b.includes(`To:      ${email}`));
  const m = emails.at(-1)?.match(/^\s+(\d{3}) ?(\d{3})\s*$/m);
  if (!m) throw new Error(`No code emailed to ${email}. Is EMAIL_DRIVER=console?`);
  return m[1] + m[2];
}

async function create(): Promise<Remembered> {
  const email = `stack-check-${Date.now()}@example.com`;
  await call("/api/auth/signup/start", { email });
  const { signupTicket } = await call("/api/auth/signup/verify", { email, code: lastCode(email) });
  const account = await buildNewAccount(PASSWORD);
  const kit = await buildRecoveryKit(account.vaultKeyBytes);
  const done = await call("/api/auth/signup/complete", {
    signupTicket,
    name: "Stack Check",
    ...account.send,
    recovery: kit.send,
  });
  const hex = (n: number) => Buffer.from(webcrypto.getRandomValues(new Uint8Array(n))).toString("hex");
  const note = { id: `note-${Date.now()}`, ciphertextHex: hex(48) };
  await call(
    "/api/vault",
    {
      ...note,
      // Titles are sealed on the device and the server refuses a plaintext one
      // (SCRUM-39); random bytes stand in for the ciphertext, which it never reads.
      titleCiphertextHex: hex(32),
      titleIvHex: hex(12),
      subcategoryId: "banks.accounts",
      mimeType: "text/plain",
      ivHex: hex(12),
      assignedBeneficiaryIds: [],
    },
    String(done.accessToken)
  );
  const remembered = { email, noteId: note.id, ciphertextHex: note.ciphertextHex };
  writeFileSync(STATE, JSON.stringify(remembered));
  console.log(`created ${email} with ${note.id}`);
  return remembered;
}

async function verify(r: Remembered = JSON.parse(readFileSync(STATE, "utf8"))): Promise<void> {
  const kdf = await call("/api/auth/prelogin", { email: r.email });
  const { authKeyHex } = await loginProof(PASSWORD, kdf as never);
  const pending = await call("/api/auth/login", { email: r.email, authKeyHex });
  const full = await call("/api/auth/code", { code: lastCode(r.email) }, String(pending.accessToken));
  const token = String(full.accessToken ?? pending.accessToken);
  const { items } = (await call("/api/vault", undefined, token)) as { items: Array<{ id: string; ciphertextHex: string }> };
  const found = items.find((x) => x.id === r.noteId);
  if (found?.ciphertextHex !== r.ciphertextHex) throw new Error(`${r.noteId} is missing for ${r.email}`);
  console.log(`signed in as ${r.email} and read ${r.noteId} back: OK`);
}

async function restartApi(): Promise<void> {
  execSync("docker compose restart api", { cwd: DEPLOY, stdio: "ignore" });
  for (let i = 0; i < 60; i++) {
    const health = await call("/api/health").catch(() => undefined);
    if (health?.database === "up") return console.log("api restarted");
    await new Promise((r) => setTimeout(r, 1_000));
  }
  throw new Error("The api did not come back within a minute.");
}

const steps: Record<string, () => Promise<void>> = {
  create: async () => void (await create()),
  verify: () => verify(),
  restart: async () => {
    const r = await create();
    await restartApi();
    await verify(r);
  },
};

const step = process.argv[2] ?? "restart";
if (!steps[step]) {
  console.error(`Unknown step "${step}". Use one of: ${Object.keys(steps).join(", ")}.`);
  process.exit(2);
}
steps[step]().catch((err: Error) => {
  console.error(`FAILED: ${err.message}`);
  process.exit(1);
});
