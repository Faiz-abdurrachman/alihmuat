import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import {
  executeFullCrisisRun,
  HttpDomainError,
  type AgentStreamEvent,
} from "@/lib/agent/orchestrator";
import {
  buildSessionCookieHeader,
  checkAndIncrementIpQuota,
  resolveOrCreateSandboxSession,
} from "@/lib/session";

export const maxDuration = 60;

const CreateRunBodySchema = z.object({
  shipmentId: z.string().min(1),
  triggerType: z
    .enum(["flood_traffic", "qc_rejection", "coldbox_failure"])
    .optional(),
  triggerLat: z.number().min(-11).max(6).optional(),
  triggerLng: z.number().min(95).max(141).optional(),
  triggerLabel: z.string().max(200).optional(),
  delayHours: z.number().min(0.5).max(48).optional(),
  currentHourWib: z.number().min(0).max(24).optional(),
  ambientTempOverrideC: z.number().min(10).max(50).optional(),
  iotBoxTempOverrideC: z.number().min(-10).max(45).optional(),
  stream: z.boolean().optional(),
});

function formatSseFrame(event: AgentStreamEvent): string {
  return `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`;
}

export async function POST(request: NextRequest) {
  const { db, sessionId, judgeBypass, clientIp } =
    await resolveOrCreateSandboxSession(request);

  const rawBody = await request.json().catch(() => null);
  const parsed = CreateRunBodySchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "INVALID_PAYLOAD",
        message: "Parameter pemicu krisis tidak valid.",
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

  const wantsStream =
    parsed.data.stream !== false &&
    (parsed.data.stream === true ||
      request.headers.get("accept")?.includes("text/event-stream"));

  const cookieHeader = buildSessionCookieHeader(sessionId);

  if (!wantsStream) {
    try {
      const result = await executeFullCrisisRun(db, {
        sessionId,
        ...parsed.data,
      });
      const res = NextResponse.json(result, { status: 201 });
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
        err instanceof Error ? err.message : "Terjadi kesalahan saat menjalankan agen.";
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
        await executeFullCrisisRun(
          db,
          {
            sessionId,
            ...parsed.data,
          },
          emit
        );
      } catch (err) {
        const code =
          err instanceof HttpDomainError ? err.code : "ORCHESTRATOR_ERROR";
        const message =
          err instanceof Error
            ? err.message
            : "Terjadi kesalahan saat menjalankan orkestrasi 5 agen.";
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
