import { NextResponse } from "next/server";
import { sentForTesting } from "@/lib/email";

/**
 * GET /api/test/mail?email= — every message sent to an address, attachments
 * included, oldest first. What a person would find in their inbox.
 *
 * Tests cannot read an inbox. 404 unless LEGACRYPT_E2E=1, like /api/test/reset.
 */
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  if (process.env.LEGACRYPT_E2E !== "1") {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }
  const email = (new URL(req.url).searchParams.get("email") ?? "").toLowerCase();
  const messages = sentForTesting().filter((m) => m.to.email.toLowerCase() === email);
  return NextResponse.json({ success: true, messages });
}
