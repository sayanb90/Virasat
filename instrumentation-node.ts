/**
 * Server start-up on the Node.js runtime, imported by instrumentation.ts.
 * Kept in its own file so the Edge build never sees Node-only code
 * (Next's instrumentation guide, "Importing runtime-specific code").
 *
 * Where the stores are kept:
 *
 * - DATABASE_URL set: Postgres (lib/persistence/postgres.ts). Production.
 * - DATA_FILE set: one JSON file (lib/persistence/snapshot.ts). Development
 *   and demos only.
 * - Neither: memory only. Allowed for development and the test harness, and
 *   refused for a production server, which would lose every account at its
 *   next restart.
 *
 * Before that, a production server refuses to start if it cannot send email
 * (lib/email, productionMailProblem) or has no key for the pieces of a
 * release (lib/handover/pieceKey.ts). Then it starts the check-in job, which
 * sends the reminder ladder.
 */
export async function startNodeServer(): Promise<void> {
  const { deliveryReportsWarning, productionMailProblem } = await import("./lib/email");
  const mailProblem = productionMailProblem();
  if (mailProblem) throw new Error(mailProblem);
  const { productionPieceKeyProblem } = await import("./lib/handover/pieceKey");
  const keyProblem = productionPieceKeyProblem();
  if (keyProblem) throw new Error(keyProblem);
  // Push may be off: said here, and never counted as a warning (lib/push).
  const { pushNotice } = await import("./lib/push");
  const notice = pushNotice();
  if (notice) console.warn(notice);
  const unheard = deliveryReportsWarning();
  if (unheard) console.warn(unheard);
  await startStores();
  // The check-in ladder's job (lib/jobs/daily.ts). Off in the test harness,
  // where the tests move time themselves, and with CHECK_IN_JOB=off.
  if (process.env.LEGACRYPT_E2E !== "1" && process.env.CHECK_IN_JOB !== "off") {
    const { startCheckInJob } = await import("./lib/jobs/daily");
    startCheckInJob();
  }
}

async function startStores() {
  if (process.env.DATABASE_URL) {
    // Accounts now outlive the process, so the key behind the fake salts for
    // unknown emails must too: a new one at each restart would show an
    // observer which addresses are real (the Authentication design page (Notion)).
    if (process.env.NODE_ENV === "production" && !process.env.AUTH_SERVER_SECRET) {
      throw new Error("AUTH_SERVER_SECRET is not set. With a database it is required, and must never change (the Runbook (Notion) §5).");
    }
    const { startPostgresPersistence } = await import("./lib/persistence/postgres");
    try {
      await startPostgresPersistence(process.env.DATABASE_URL);
    } catch (err) {
      if (process.env.NODE_ENV !== "production") throw err;
      // The database is not up yet (after a reboot either may be first), or
      // another server still has it. Next calls this once: a server that
      // went on would answer 500 for ever. So it ends, and Docker starts it
      // again, until the database is there. Nothing is lost: it has taken nothing.
      console.error("[data] could not start on the database, stopping to be started again:", err instanceof Error ? err.message : err);
      process.exit(1);
    }
    return;
  }
  if (process.env.DATA_FILE) {
    const { startFilePersistence } = await import("./lib/persistence/snapshot");
    startFilePersistence(process.env.DATA_FILE);
    return;
  }
  if (process.env.NODE_ENV === "production" && process.env.LEGACRYPT_E2E !== "1" && process.env.ALLOW_MEMORY_ONLY !== "1") {
    throw new Error(
      "DATABASE_URL is not set. A production server without a database loses every account when it restarts. " +
        "Set DATABASE_URL (the Runbook (Notion) §5), or ALLOW_MEMORY_ONLY=1 for a throwaway server."
    );
  }
}
