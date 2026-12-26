/**
 * legaCrypt - The one place a route learns who is calling.
 *
 * Every route under app/api/ either calls `requireSession` first (or, for the
 * steps of signing in, `requireStep`), or is on the public allow-list below.
 * `e2e/auth.spec.ts` walks the route tree and fails if a route is neither, so
 * a new route cannot quietly ship open.
 */

import { NextResponse, after } from "next/server";
import { requestPersist, saving } from "../persistence/signal";
import { enoughCodesSent, enoughWrongCodes, sessionForToken, stageOf, userFor, type CodeFor, type Outcome, type Stage } from "./flows";
import { clientAddress, hit } from "./rateLimit";
import type { SessionRecord, UserRecord } from "./types";
import { vaultFor, type MockZeroKnowledgeDatabase } from "../state/mockDatabase";

/**
 * Routes that answer without a session, and why. Paths are relative to
 * /api. Anything not listed here must call `requireSession` or `requireStep`.
 */
export const PUBLIC_ROUTES: Record<string, string> = {
  "auth/prelogin": "Before sign-in there is no session.",
  "auth/signup/start": "Before sign-up there is no session.",
  "auth/signup/verify": "Before sign-up there is no session.",
  "auth/signup/complete": "Carries its own single-use sign-up ticket.",
  "auth/login": "Tier one itself.",
  "auth/social/nonce": "Before sign-in there is no session.",
  "auth/social": "Tier one itself, verified against the provider.",
  "auth/refresh": "Carries its own single-use refresh token.",
  "auth/recovery/device/start": "The user has forgotten their password.",
  "auth/recovery/kit/start": "The user has forgotten their password.",
  "auth/recovery/kit/status": "Carries its own recovery token.",
  "auth/recovery/kit/complete": "Carries its own recovery token.",
  "auth/recovery/kit/cancel": "The Owner's veto, by emailed link. Can only delay.",
  "handover/holder": "A Witness or Beneficiary has no account; carries the link id from the Owner's email.",
  "handover/code": "Emails a code to the address the Owner gave for that link id.",
  "handover/check": "Carries the link id and the hash of the piece from the Owner's email.",
  "handover/confirm": "Carries the link id, the emailed code and the piece from the Owner's email.",
  "handover/stop": "The Owner's veto, by emailed link (or their session). Can only delay.",
  health: "Only whether the API and its database are up; nothing about any account",
  "billing/web/start": "Emails a code to the address; the same answer for every address.",
  "billing/web/verify": "Checks that code. Gives a ticket for the plans page only.",
  "billing/web/account": "Needs that ticket (lib/billing/visit.ts).",
  "billing/web/checkout": "Needs that ticket (lib/billing/visit.ts).",
  "billing/web/cancel": "Needs that ticket (lib/billing/visit.ts).",
  "billing/webhook": "Called by the payment provider; verified by its signature.",
  "email/webhook": "Called by the email provider; must carry the secret we gave it.",
  "test/reset": "Test harness only; 404 unless LEGACRYPT_E2E=1.",
  "test/codes": "Test harness only; 404 unless LEGACRYPT_E2E=1.",
  "test/clock": "Test harness only; 404 unless LEGACRYPT_E2E=1.",
  "test/mail": "Test harness only; 404 unless LEGACRYPT_E2E=1.",
  "test/job": "Test harness only; 404 unless LEGACRYPT_E2E=1.",
};

export function bearer(req: Request): string | null {
  const header = req.headers.get("authorization") ?? "";
  const match = header.match(/^Bearer\s+(\S+)$/i);
  return match ? match[1] : null;
}

export interface Caller {
  session: SessionRecord;
  user: UserRecord;
  vault: MockZeroKnowledgeDatabase;
}

/**
 * Writes to the database right after this request's answer is sent, for
 * routes that answer without `respond` (the vault, settings, heartbeat and
 * so on). Called from `requireStep`, so a signed-in change is never left
 * waiting for the once-a-second write. Reads change nothing and skip it.
 */
export function persistAfterResponse(req: Request): void {
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return;
  try {
    after(requestPersist);
  } catch {
    // Not inside a request (a unit test calling the handler directly).
    requestPersist();
  }
}

const NOT_SIGNED_IN = { success: false, error: "Please sign in.", code: "unauthenticated" };

/**
 * For the steps of signing in and recovering, which come before there is an
 * Owner to speak of: the session alone. It can be one that belongs to nobody
 * (`strangerEmail` in types.ts), and it must be answered like any other.
 */
export function requireStep(req: Request, stage: Stage | Stage[]): { session: SessionRecord } | NextResponse {
  const session = sessionForToken(bearer(req));
  if (!session || !(userFor(session) || session.strangerEmail)) {
    return NextResponse.json(NOT_SIGNED_IN, { status: 401 });
  }
  persistAfterResponse(req);
  const allowed = Array.isArray(stage) ? stage : [stage];
  if (!allowed.includes(stageOf(session))) {
    return NextResponse.json(
      {
        success: false,
        error: "Please finish unlocking legaCrypt first.",
        code: "locked",
        needs: session.needs,
      },
      { status: 403 }
    );
  }
  return { session };
}

/**
 * Resolves the caller, or returns the response to send instead: a signed-in,
 * unlocked Owner, which is who almost every route is for.
 */
export function requireSession(req: Request): Caller | NextResponse {
  const step = requireStep(req, "full");
  if (step instanceof NextResponse) return step;
  const user = userFor(step.session);
  if (!user) return NextResponse.json(NOT_SIGNED_IN, { status: 401 });
  return { session: step.session, user, vault: vaultFor(user.id) };
}

export function isResponse(value: unknown): value is NextResponse {
  return value instanceof NextResponse;
}

/** The answer when a change is not in the database. */
function notSaved(): NextResponse {
  return NextResponse.json(
    { success: false, error: "We could not save this just now. Please try again in a few minutes.", code: "not_saved" },
    { status: 503, headers: { "Retry-After": "60" } }
  );
}

/**
 * Runs a route whose "yes" a person relies on (a note kept, a Witness named,
 * a check-in), and lets the "yes" out only once the change is in the
 * database. Memory alone does not count: it is gone if the server stops.
 *
 * - Nothing can be saved now: refused before anything changes, so the app
 *   and the server never disagree about, say, which password is the new one.
 * - It could not be saved after all: the change stays in memory and is still
 *   tried, but the person is told it is not saved, never that it is.
 *
 * `always`: for "I am here", in each of its forms. It takes effect at once
 * whatever the database does, because the reminders and a release are run
 * from memory. The person is still told if it could not be saved.
 *
 * Without a database (development, the tests) this only runs the route.
 */
export async function whenSaved(
  req: Request,
  route: (req: Request) => Promise<Response> | Response,
  { always = false }: { always?: boolean } = {}
): Promise<Response> {
  const db = saving();
  if (!db) return route(req);
  // Read before the route runs: it may give the session a new token.
  const userId = sessionForToken(bearer(req))?.userId;
  if (!always && !(await db.working())) return notSaved();
  const res = await route(req);
  return res.ok && !(await db.saved(userId)) ? notSaved() : res;
}

/** Turns a flow outcome into the route's JSON answer. */
export function respond<T>(outcome: Outcome<T>): NextResponse {
  // Whatever the flow changed is written to the database right after this
  // answer (lib/persistence/signal.ts); routes that answer otherwise are
  // covered by the once-a-second write.
  requestPersist();
  if (outcome.ok) return NextResponse.json({ success: true, ...(outcome.data as object) });
  return NextResponse.json(
    { success: false, error: outcome.error, ...(outcome.detail ?? {}) },
    { status: outcome.status }
  );
}

/**
 * One network's part of the codes for one address, for the purposes anyone
 * can start knowing only an address: sign-up, a recovery, the plans page.
 * Without it, one computer could use up the whole allowance and keep the
 * person it belongs to waiting (lib/auth/codeLimits.ts).
 */
export function limitCodeShare(req: Request, kind: "codeEmails" | "codeTries", code: CodeFor | null): NextResponse | null {
  if (!code || !hit(kind, `${clientAddress(req)}|${code.purpose}:${code.email}`)) return null;
  return respond(kind === "codeEmails" ? enoughCodesSent() : enoughWrongCodes());
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    return body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
