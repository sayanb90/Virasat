import { NextResponse } from "next/server";
import { isResponse, requireSession } from "@/lib/auth/http";
import { addHolder, changeHolder, forOwner, removeHolder } from "@/lib/handover/holders";
import { MAX_WITNESSES } from "@/lib/state/mockDatabase";

/**
 * The Owner's Witnesses: one or two people outside the family's interest
 * who confirm a death (the Authentication design page (Notion) §7). Naming one sends nothing;
 * the Owner's own mail app sends them their email.
 */
export async function GET(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  return NextResponse.json({ success: true, witnesses: caller.vault.getWitnesses().map(forOwner), max: MAX_WITNESSES });
}

export async function POST(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  return addHolder(req, caller, "witness");
}

export async function PATCH(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  return changeHolder(req, caller);
}

export async function DELETE(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  return removeHolder(req, caller, "witness");
}
