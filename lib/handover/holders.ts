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
import { emailAddress, personText } from "../text";
import { MAX_WITNESSES, newLinkId, type BeneficiaryRecord, type WitnessRecord } from "../state/mockDatabase";
import type { HolderRole } from "./code";
import { notArriving, sameAddress } from "../contact/reach";

function bad(status: number, error: string): NextResponse {
  return NextResponse.json({ success: false, error }, { status });
}

/** The address typed for a Witness or Beneficiary, or the answer that says why it cannot be one. `who`: whose it is to be, if they are named already. */
function holderEmail(typed: unknown, caller: Caller, who?: string): string | NextResponse {
  if (String(typed ?? "").trim().length > 254) return bad(400, "That name or address is too long.");
  const email = emailAddress(typed);
  if (!email) return bad(400, "Please enter a valid email address.");
  if (sameAddress(email, caller.user.email)) return bad(400, "That is your own address. Please name someone else.");
  const others = [...caller.vault.getWitnesses(), ...caller.vault.getBeneficiaries()].filter((p) => p.id !== who);
  // One person cannot be both: a Witness exists to confirm from outside
  // the family's interest, and holding both pieces would let one person
  // do what the rule needs two for.
  return others.some((p) => sameAddress(p.email, email)) ? bad(409, "You have already named that person.") : email;
}

/** A Witness or Beneficiary as the Owner's screens need them: whether our emails arrive, not each report about them. */
export function forOwner<T extends WitnessRecord | BeneficiaryRecord>({ reach, ...person }: T) {
  return { ...person, emailNotArriving: notArriving(reach, person.email) };
}

/** A name, an email address and, for a Beneficiary, how they are related. */
export async function addHolder(req: Request, caller: Caller, role: HolderRole): Promise<NextResponse> {
  const db = caller.vault;
  const body = await readJson(req);
  const name = personText(body.name);
  const email = holderEmail(body.email, caller);
  if (email instanceof NextResponse) return email;
  if (!name) return bad(400, "Please enter their name.");
  if (name.length > 80) return bad(400, "That name or address is too long.");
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
      : db.addBeneficiary({ ...base, relationship: personText(body.relationship, 40) || "Family" } satisfies BeneficiaryRecord);
  requestPersist();
  return NextResponse.json({ success: true, person: record });
}

/**
 * `PATCH ?id=` with `{ sent: true, language }`: the Owner says the email has
 * gone, and in which language. Or with `{ email }`: they correct the address.
 */
export async function changeHolder(req: Request, caller: Caller): Promise<NextResponse> {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return bad(400, "Missing id.");
  const body = await readJson(req);
  if (body.email !== undefined) {
    const email = holderEmail(body.email, caller, id);
    if (email instanceof NextResponse) return email;
    if (!caller.vault.changeHolderEmail(id, email)) return bad(404, "That person is not on your list.");
    requestPersist();
    return NextResponse.json({ success: true });
  }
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
