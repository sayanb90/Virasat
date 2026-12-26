import { NextResponse } from "next/server";
import { isResponse, requireSession, whenSaved } from "@/lib/auth/http";
import { addHolder, markSent, removeHolder } from "@/lib/handover/holders";

/**
 * The people the Owner's notes go to. Each receives, at release, a
 * password-protected PDF and the code to open it (the Authentication design page (Notion)
 * §7). Nobody holds a key pair: the server never generates, stores or sees
 * a private key for anyone.
 */
export async function GET(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  return NextResponse.json({ success: true, beneficiaries: caller.vault.getBeneficiaries() });
}

export async function POST(req: Request) {
  return whenSaved(req, add);
}

async function add(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  return addHolder(req, caller, "beneficiary");
}

export async function PATCH(req: Request) {
  return whenSaved(req, sent);
}

async function sent(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  return markSent(req, caller);
}

export async function DELETE(req: Request) {
  return whenSaved(req, remove);
}

async function remove(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  return removeHolder(req, caller, "beneficiary");
}
