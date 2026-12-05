import { NextResponse } from "next/server";
import { limitByAddress } from "@/lib/auth/rateLimit";
import { readJson, respond } from "@/lib/auth/http";
import { requestHolderCode } from "@/lib/handover/release";

/** POST { link }: emails a 6-digit code to the address the Owner gave for this person. */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "code");
  if (limited) return limited as NextResponse;
  const body = await readJson(req);
  return respond(await requestHolderCode(body.link));
}
