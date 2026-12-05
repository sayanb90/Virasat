import { NextResponse } from "next/server";
import { limitByAddress } from "@/lib/auth/rateLimit";
import { readJson, respond } from "@/lib/auth/http";
import { checkHolder } from "@/lib/handover/release";

/**
 * POST { link, hash }: "Check it still works". The page hashes the piece on
 * the person's device and sends only the hash.
 */
export async function POST(req: Request) {
  const limited = limitByAddress(req, "code");
  if (limited) return limited as NextResponse;
  const body = await readJson(req);
  return respond(await checkHolder(body.link, body.hash));
}
