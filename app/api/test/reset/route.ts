import { NextResponse } from "next/server";
import { resetVaultsForTesting } from "@/lib/state/mockDatabase";
import { authStore } from "@/lib/auth/store";
import { resetClockForTesting } from "@/lib/auth/clock";
import { resetOutbox, sentForTesting } from "@/lib/email";
import { resetContacts } from "@/lib/contact/log";
import { resetLedger } from "@/lib/billing";
import { resetBillingAccounts } from "@/lib/billing/accounts";

/**
 * Resets the in-memory store so end-to-end specs do not leak state into one
 * another.
 *
 * This exists only for tests and is unreachable unless LEGACRYPT_E2E=1 is set
 * in the environment, which only the Playwright config does. Any other
 * deployment gets a 404 — the route may as well not be there.
 */
export const dynamic = "force-dynamic";

function enabled(): boolean {
  return process.env.LEGACRYPT_E2E === "1";
}

export async function POST() {
  if (!enabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  resetVaultsForTesting();
  authStore.resetForTesting();
  resetClockForTesting();
  resetOutbox();
  resetContacts();
  sentForTesting().length = 0;
  resetLedger();
  resetBillingAccounts();
  return NextResponse.json({ success: true });
}

export async function GET() {
  if (!enabled()) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  return NextResponse.json({ success: true, enabled: true });
}
