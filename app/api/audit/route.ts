import { NextResponse } from "next/server";
import { isResponse, requireSession } from "@/lib/auth/http";
import { byTime, contactActivity } from "@/lib/contact/activity";

// GET /api/audit - The security log: what happened, and every time we tried to reach someone
export async function GET(req: Request) {
  const caller = requireSession(req);
  if (isResponse(caller)) return caller;
  const db = caller.vault;
  const logs = byTime(db.getAuditLogs(), contactActivity(caller.user.id, db));
  return NextResponse.json({
    success: true,
    logs,
  });
}
