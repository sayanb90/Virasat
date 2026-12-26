import { NextResponse } from "next/server";
import { respond } from "@/lib/auth/http";
import { resolveDriver } from "@/lib/billing";
import { stopPlan } from "@/lib/billing/purchase";
import { requireVisit } from "@/lib/billing/visit";

/** POST /api/billing/web/cancel — stops the plan, from the plans page. */
export async function POST(req: Request) {
  const user = requireVisit(req);
  if (user instanceof NextResponse) return user;
  return respond(await stopPlan(user.id, resolveDriver()));
}
