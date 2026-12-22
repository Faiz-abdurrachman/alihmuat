import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { executeHitlDispatch, HttpDomainError } from "@/lib/agent/orchestrator";
import {
  buildSessionCookieHeader,
  resolveOrCreateSandboxSession,
} from "@/lib/session";

const DispatchBodySchema = z.object({
  decision: z.string().max(40).optional(),
  approvalConfirmed: z.boolean().optional(),
  idempotencyKey: z.string().max(120).optional(),
  selectedBuyerId: z.string().max(80).optional(),
  managerName: z.string().max(100).optional(),
  note: z.string().max(300).optional(),
});

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/runs/[id]/dispatch">
) {
  const { id } = await ctx.params;
  const { db, sessionId } = await resolveOrCreateSandboxSession(request);

  const rawBody = await request.json().catch(() => ({}));
  const parsed = DispatchBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_PAYLOAD",
        message: "Format parameter dispatch melebihi batas atau tidak valid.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  try {
    const result = await executeHitlDispatch(db, {
      sessionId,
      runId: id,
      decision: parsed.data.decision,
      approvalConfirmed: parsed.data.approvalConfirmed === true,
      idempotencyKey: parsed.data.idempotencyKey,
      selectedBuyerId: parsed.data.selectedBuyerId,
      managerName: parsed.data.managerName,
      note: parsed.data.note,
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
