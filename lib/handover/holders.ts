/**
 * Adding, listing and removing Witnesses and Beneficiaries, for the Owner's
 * own routes. legaCrypt sends them nothing when they are named: the Owner's
 * own mail app sends each one the email with their piece of the code
 * (the Authentication design page (Notion) §7). If legaCrypt sent it, legaCrypt would hold every
 * piece.
 */

import { isLanguageOn } from "../i18n/languages";
import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import type { Caller } from "../auth/http";
import { readJson } from "../auth/http";
import { requestPersist } from "../persistence/signal";
import { MAX_WITNESSES, newLinkId, type BeneficiaryRecord, type WitnessRecord } from "../state/mockDatabase";
import type { HolderRole } from "./code";

function bad(status: number, error: string): NextResponse {
  return NextResponse.json({ success: false, error }, { status });
}

/** A name, an email address and, for a Beneficiary, how they are related. */
export async function addHolder(req: Request, caller: Caller, role: HolderRole): Promise<NextResponse> {
  const db = caller.vault;
  const body = await readJson(req);
  const email = String(body.email ?? "").trim();
  const name = String(body.name ?? "").trim();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return bad(400, "Please enter a valid email address.");
  if (!name) return bad(400, "Please enter their name.");
  if (name.length > 80 || email.length > 254) return bad(400, "That name or address is too long.");
  if (email.toLowerCase() === caller.user.email.toLowerCase()) {
    return bad(400, "That is your own address. Please name someone else.");
  }

  const everyone = [...db.getWitnesses(), ...db.getBeneficiaries()];
  if (everyone.some((p) => p.email.toLowerCase() === email.toLowerCase())) {
    // One person cannot be both: a Witness exists to confirm from outside
    // the family's interest, and holding both pieces would let one person
    // do what the rule needs two for.
    return bad(409, "You have already named that person.");
  }
  if (role === "witness" && db.getWitnesses().length >= MAX_WITNESSES) {
    return bad(409, `You can name at most ${MAX_WITNESSES} Witnesses.`);
  }

  const base = {
    id: `${role === "witness" ? "wit" : "ben"}-${randomBytes(6).toString("hex")}`,
    name,
    email,
    linkId: newLinkId(),
    createdAt: new Date().toISOString(),
  };
  const record =
    role === "witness"
      ? db.addWitness(base satisfies WitnessRecord)
      : db.addBeneficiary({ ...base, relationship: String(body.relationship ?? "").trim().slice(0, 40) || "Family" } satisfies BeneficiaryRecord);
  requestPersist();
  return NextResponse.json({ success: true, person: record });
}

/** `PATCH ?id=` with `{ sent: true, language }`: the Owner says the email has gone, and in which language. */
export async function markSent(req: Request, caller: Caller): Promise<NextResponse> {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return bad(400, "Missing id.");
  const body = await readJson(req);
  if (body.sent !== true) return bad(400, "Nothing to change.");
  const sentIn = isLanguageOn(body.language) ? body.language : "en";
  if (!caller.vault.markHolder(id, "sentAt", undefined, sentIn)) return bad(404, "That person is not on your list.");
  requestPersist();
  return NextResponse.json({ success: true });
}

export function removeHolder(req: Request, caller: Caller, role: HolderRole): NextResponse {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return bad(400, "Missing id.");
  const done = role === "witness" ? caller.vault.deleteWitness(id) : caller.vault.deleteBeneficiary(id);
  requestPersist();
  return NextResponse.json({ success: done });
}
