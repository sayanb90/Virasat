import { NextResponse } from "next/server";
import { now } from "@/lib/auth/clock";
import { persistAfterResponse, whenSaved } from "@/lib/auth/http";
import { deliveryWebhook } from "@/lib/email";
import type { DeliveryWebhook } from "@/lib/email/types";
import { applyDeliveryReports } from "@/lib/contact/reports";

/**
 * POST /api/email/webhook
 *
 * The email provider tells us what became of our emails: delivered, bounced,
 * blocked, marked as spam. This is how we learn that the Owner is not silent
 * but simply not being reached (lib/contact/reports.ts).
 *
 * Only a call that carries the provider's secret is read at all, and with no
 * secret configured every call is refused: a made-up "delivered" could hide
 * that the Owner was never warned. If applying a report fails, the answer is
 * a 500, so that the provider sends it again; one we have had is not applied
 * twice.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const webhook = deliveryWebhook();
  if (!webhook?.accepts(req.headers)) {
    return NextResponse.json({ success: false, error: "This call did not carry the right token." }, { status: 401 });
  }
  // Not in the database yet counts as not received: the provider sends it again.
  return whenSaved(req, () => receive(req, webhook));
}

async function receive(req: Request, webhook: DeliveryWebhook) {
  persistAfterResponse(req);
  const received = now();
  const reports = webhook.read(await req.text(), received);
  if (!reports) {
    return NextResponse.json({ success: false, error: "This is not a delivery report." }, { status: 400 });
  }
  try {
    return NextResponse.json({ success: true, ...applyDeliveryReports(reports, received) });
  } catch (err) {
    console.error(`[email] a delivery report could not be applied: ${err instanceof Error ? err.message : String(err)}`);
    return NextResponse.json({ success: false, error: "The report could not be applied. Please send it again." }, { status: 500 });
  }
}
