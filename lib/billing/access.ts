/**
 * legaCrypt - What a lapsed account may still do.
 *
 * The one place the server turns an entitlement state into a refusal. Only
 * adding or changing a note is ever refused. Everything that keeps the
 * Owner safe or gets the notes to the family stays open in every state, on
 * purpose: reading and deleting notes, checking in, stopping a release,
 * signing in and recovering, and naming Witnesses, Beneficiaries and the
 * handover code. Closing any of those over a payment could leave the notes
 * with no way out.
 *
 * With billing off (the stub driver), or a gateway that is not configured,
 * nobody is restricted: a mistake in our settings must never lock an Owner.
 */

import { NextResponse } from "next/server";
import { getBillingAccount } from "./accounts";
import { effects, type Effects, type EntitlementState } from "./entitlement";
import { billingIsOn } from "./index";

export function accessFor(userId: string): Effects["access"] {
  const account = getBillingAccount(userId);
  if (!account || !billingIsOn()) return "full";
  return effects(account.state).access;
}

const WHY: Partial<Record<EntitlementState, string>> = {
  released: "Your notes have been sent to your family, so they can no longer be changed.",
  archived: "This account is closed to changes. You can still read your notes.",
};
const LAPSED = "Your plan has ended. You can read your notes, but not add or change them, until it is renewed. Nothing has been deleted.";

/** The response to send instead of changing a note, or null when it is allowed. */
export function refuseIfReadOnly(userId: string): NextResponse | null {
  if (accessFor(userId) === "full") return null;
  const state = getBillingAccount(userId)!.state;
  return NextResponse.json({ success: false, error: WHY[state] ?? LAPSED, code: "read_only" }, { status: 403 });
}
