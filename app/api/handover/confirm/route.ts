import { NextResponse } from "next/server";
import { limitByAddress } from "@/lib/auth/rateLimit";
import { readJson, respond, whenSaved } from "@/lib/auth/http";
import { confirmDeath } from "@/lib/handover/release";

/**
 * POST { link, code, piece }: a Witness or Beneficiary confirms the Owner
 * has passed away. Needs the emailed code and the piece from the Owner's
 * email, which the page reads from after the `#` of the link.
 */
export async function POST(req: Request) {
  return whenSaved(req, confirm);
}

async function confirm(req: Request) {
  const limited = limitByAddress(req, "code");
  if (limited) return limited as NextResponse;
  const body = await readJson(req);
  return respond(await confirmDeath(body.link, body.code, body.piece));
}
