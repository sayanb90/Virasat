/**
 * legaCrypt - Sends the emails the mock accounts' state calls for.
 *
 * For each seeded Owner: whatever the check-in ladder says is due (gentle,
 * urgent or final reminders; at the ladder's end, a request to every
 * Witness and Beneficiary to check on the Owner). The same code path the
 * server uses (lib/email/dispatch.ts), through the configured driver, at
 * most once each (the outbox remembers).
 *
 * The emails Witnesses and Beneficiaries get from the Owner are not sent
 * here: they go from the Owner's own mail app, never from legaCrypt. The seed
 * script prints their links instead.
 */

import { listOutbox } from "../email";
import { dispatchDueEmails } from "../email/dispatch";
import { vaultFor } from "../state/mockDatabase";
import type { SeededAccount } from "./mockDb";

export interface SentRow {
  owner: string;
  to: string;
  subject: string;
  status: "sent" | "failed" | "skipped";
  error?: string;
}

export async function sendMockEmails(accounts: SeededAccount[]): Promise<SentRow[]> {
  const rows: SentRow[] = [];
  for (const a of accounts) {
    const before = listOutbox().length;
    const vault = vaultFor(a.userId);
    await dispatchDueEmails(vault, { name: a.name, email: a.email });

    // The outbox is newest first; report this owner's in the order sent.
    for (const e of listOutbox().slice(0, listOutbox().length - before).reverse()) {
      rows.push({ owner: a.email, to: e.to, subject: e.subject, status: e.status, ...(e.error ? { error: e.error } : {}) });
    }
  }
  return rows;
}
