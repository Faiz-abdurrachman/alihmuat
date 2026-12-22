import { NextResponse, type NextRequest } from "next/server";
import { resetSandboxSession } from "@/db/seed";
import {
  buildSessionCookieHeader,
  resolveOrCreateSandboxSession,
} from "@/lib/session";

export async function POST(request: NextRequest) {
  const { db, sessionId } = await resolveOrCreateSandboxSession(request);
  const reset = await resetSandboxSession(db, sessionId);

  const response = NextResponse.json({
    status: "reset",
    sessionId: reset.sessionId,
    shipmentCount: reset.shipmentCount,
    farmerLotCount: reset.farmerLotCount,
  });

  response.headers.append("Set-Cookie", buildSessionCookieHeader(reset.sessionId));
  return response;
}
