import { isResponse, requireSession, respond } from "@/lib/auth/http";
import { resolveDriver } from "@/lib/billing";
import { stopPlan } from "@/lib/billing/purchase";

/** POST /api/billing/cancel — stops the plan, from the app. Stopping is always possible where the plan is shown. */
export async function POST(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  return respond(await stopPlan(caller.user.id, resolveDriver()));
}
