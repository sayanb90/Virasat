/**
 * Child process for persistence-postgres.test.ts: starts Postgres
 * persistence the way the server does (signal handling on, no timely
 * backstop), changes one record, says "ready" and waits for SIGTERM.
 */
import { startPostgresPersistence } from "@/lib/persistence/postgres";
import { vaultFor } from "@/lib/state/mockDatabase";

async function main() {
  await startPostgresPersistence(process.env.TEST_DATABASE_URL!, {
    log: () => {},
    intervalMs: 3_600_000,
    drainMs: 50,
  });
  vaultFor("user-sigterm").addVaultItem({
    id: "note-sigterm",
    title: "t",
    subcategoryId: "banks.accounts",
    mimeType: "text/plain",
    ciphertextHex: "ab",
    ivHex: "cd",
    encryptedChestKeyHex: "ef",
    assignedBeneficiaryIds: [],
    createdAt: new Date(0).toISOString(),
    updatedAt: new Date(0).toISOString(),
  } as never);
  process.stdout.write("ready\n");
  setInterval(() => {}, 1_000);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
