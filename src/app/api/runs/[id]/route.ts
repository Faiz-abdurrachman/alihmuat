import { connection, NextResponse, type NextRequest } from "next/server";
import { getRunWithAuditTrail } from "@/lib/agent/orchestrator";
import {
  buildSessionCookieHeader,
  resolveOrCreateSandboxSession,
} from "@/lib/session";

export async function GET(
  request: NextRequest,
  ctx: RouteContext<"/api/runs/[id]">
) {
  await connection();
  const { id } = await ctx.params;
  const { db, sessionId } = await resolveOrCreateSandboxSession(request);

  const data = await getRunWithAuditTrail(db, sessionId, id);
  if (!data) {
    return NextResponse.json(
      { error: "RUN_NOT_FOUND", message: "Crisis run tidak ditemukan." },
      { status: 404 }
    );
  }

  const response = NextResponse.json(data);
  response.headers.append("Set-Cookie", buildSessionCookieHeader(sessionId));
  return response;
}
