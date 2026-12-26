/**
 * legaCrypt - A visit to the plans page on our website.
 *
 * The Android app may not sell a plan itself (Google's rules; SCRUM-314), so
 * plans are bought on the website. The Owner proves the account is theirs
 * with an emailed code, and gets a ticket that can see, buy and stop a plan
 * and nothing else: no notes, no settings, no names. The password is never
 * asked for on a web page, because it is what locks the notes.
 *
 * Tickets are in memory only, half an hour long. After a restart the Owner
 * asks for another code.
 */

import { NextResponse } from "next/server";
import { createHash, randomBytes } from "node:crypto";
import { nowMs } from "../auth/clock";
import { bearer, persistAfterResponse } from "../auth/http";
import { authStore } from "../auth/store";
import type { UserRecord } from "../auth/types";

export const VISIT_MS = 30 * 60_000;

// On globalThis: see lib/state/mockDatabase.ts.
const g = globalThis as { __legacryptBillingVisits?: Map<string, { userId: string; expiresAt: number }> };
const visits = (g.__legacryptBillingVisits ??= new Map());

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export function openVisit(userId: string): { token: string; expiresAt: number } {
  for (const [key, v] of visits) if (v.expiresAt <= nowMs()) visits.delete(key);
  const token = randomBytes(32).toString("base64url");
  const expiresAt = nowMs() + VISIT_MS;
  visits.set(hash(token), { userId, expiresAt });
  return { token, expiresAt };
}

/** The Owner this ticket belongs to, or the answer to send instead. */
export function requireVisit(req: Request): UserRecord | NextResponse {
  const token = bearer(req);
  const visit = token ? visits.get(hash(token)) : undefined;
  const user = visit && visit.expiresAt > nowMs() ? authStore.users.get(visit.userId) : undefined;
  if (!user) {
    return NextResponse.json(
      { success: false, error: "Please ask for a new code to go on.", code: "unauthenticated" },
      { status: 401 }
    );
  }
  persistAfterResponse(req);
  return user;
}

export function closeVisitsForTesting(): void {
  visits.clear();
}
