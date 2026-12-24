import crypto from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  executePartialReplan,
  HttpDomainError,
  type AgentStreamEvent,
} from "@/lib/agent/orchestrator";
import {
  buildSessionCookieHeader,
  checkAndIncrementIpQuota,
  resolveOrCreateSandboxSession,
} from "@/lib/session";

export const maxDuration = 60;

const ReplanBodySchema = z.object({
  idempotencyKey: z.string().min(4).max(120).optional(),
  managerName: z.string().min(1).max(100).default("Manajer Operasional"),
  reason: z.string().min(1).max(300).default("Ubah kendala pembeli koridor"),
  excludeBuyerIds: z.array(z.string().max(80)).max(20).default([]),
  maxExtraFuelIdr: z.number().positive().nullable().optional(),
  requireImmediateUnload: z.boolean().optional(),
  stream: z.boolean().optional(),
});

function formatSseFrame(event: AgentStreamEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export async function POST(
  request: NextRequest,
  ctx: RouteContext<"/api/runs/[id]/replan">
) {
  const { id } = await ctx.params;
  const { db, sessionId, judgeBypass, clientIp } =
    await resolveOrCreateSandboxSession(request);

  const rawBody = await request.json().catch(() => null);
  const parsed = ReplanBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_PAYLOAD",
        message: "Parameter Partial Re-Plan tidak valid.",
        issues: parsed.error.issues,
      },
      { status: 400 }
    );
  }

  const quota = await checkAndIncrementIpQuota(db, {
    clientIp,
    sessionId,
    judgeBypass,
  });
  if (!quota.allowed) {
    return NextResponse.json(
      {
        error: "RATE_LIMIT_EXCEEDED",
        message:
          "Batas simulasi publik per jam tercapai. Gunakan parameter ?demo_key= untuk akses tanpa batas juri.",
      },
      { status: 429 }
    );
  }

  const idempotencyKey =
    parsed.data.idempotencyKey ?? `replan-${id}-${crypto.randomUUID()}`;
  const wantsStream =
    parsed.data.stream !== false &&
    (parsed.data.stream === true ||
      request.headers.get("accept")?.includes("text/event-stream"));
  const cookieHeader = buildSessionCookieHeader(sessionId);

  if (!wantsStream) {
    try {
      const result = await executePartialReplan(db, {
        sessionId,
        runId: id,
        idempotencyKey,
        managerName: parsed.data.managerName,
        reason: parsed.data.reason,
        excludeBuyerIds: parsed.data.excludeBuyerIds,
        maxExtraFuelIdr: parsed.data.maxExtraFuelIdr,
        requireImmediateUnload: parsed.data.requireImmediateUnload,
      });
      const res = NextResponse.json(result);
      res.headers.append("Set-Cookie", cookieHeader);
      return res;
    } catch (err) {
      if (err instanceof HttpDomainError) {
        return NextResponse.json(
          { error: err.code, message: err.message, details: err.details },
          { status: err.status }
        );
      }
      const message =
        err instanceof Error ? err.message : "Gagal menjalankan Partial Re-Plan.";
      return NextResponse.json(
        { error: "INTERNAL_ERROR", message },
        { status: 500 }
      );
    }
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    async start(controller) {
      const emit = (event: AgentStreamEvent) => {
        controller.enqueue(encoder.encode(formatSseFrame(event)));
      };

      try {
        await executePartialReplan(
          db,
          {
            sessionId,
            runId: id,
            idempotencyKey,
            managerName: parsed.data.managerName,
            reason: parsed.data.reason,
            excludeBuyerIds: parsed.data.excludeBuyerIds,
            maxExtraFuelIdr: parsed.data.maxExtraFuelIdr,
            requireImmediateUnload: parsed.data.requireImmediateUnload,
          },
          emit
        );
      } catch (err) {
        const code = err instanceof HttpDomainError ? err.code : "REPLAN_ERROR";
        const message =
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat Partial Re-Plan.";
        emit({ type: "error", code, message });
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    status: 200,
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Set-Cookie": cookieHeader,
    },
  });
}
