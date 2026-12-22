import { NextResponse, type NextRequest } from "next/server";
import { executeHitlDispatch, HttpDomainError } from "@/lib/agent/orchestrator";
import {
  buildSessionCookieHeader,
  resolveOrCreateSandboxSession,
} from "@/lib/session";

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/runs/[id]/dispatch">
) {
  const { id } = await ctx.params;
  const { db, sessionId } = await resolveOrCreateSandboxSession(request);

  const body = (await request.json().catch(() => ({}))) as Record<
    string,
    unknown
  >;

  try {
    const result = await executeHitlDispatch(db, {
      sessionId,
      runId: id,
      decision: typeof body.decision === "string" ? body.decision : undefined,
      approvalConfirmed: body.approvalConfirmed === true,
      idempotencyKey:
        typeof body.idempotencyKey === "string" ? body.idempotencyKey : undefined,
      selectedBuyerId:
        typeof body.selectedBuyerId === "string"
          ? body.selectedBuyerId
          : undefined,
      managerName:
        typeof body.managerName === "string" ? body.managerName : undefined,
      note: typeof body.note === "string" ? body.note : undefined,
    });

    const response = NextResponse.json(result, { status: 200 });
    response.headers.append("Set-Cookie", buildSessionCookieHeader(sessionId));
    return response;
  } catch (err) {
    if (err instanceof HttpDomainError) {
      return NextResponse.json(
        { error: err.code, message: err.message, details: err.details },
        { status: err.status }
      );
    }
    const message =
      err instanceof Error ? err.message : "Gagal mengeksekusi dispatch HITL.";
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message },
      { status: 500 }
    );
  }
}
