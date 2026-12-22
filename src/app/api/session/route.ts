import { desc, eq } from "drizzle-orm";
import { connection, NextResponse, type NextRequest } from "next/server";
import { crisisRuns, farmerLots, secondaryBuyers, shipments } from "@/db/schema";
import {
  buildSessionCookieHeader,
  resolveOrCreateSandboxSession,
} from "@/lib/session";

export async function GET(request: NextRequest) {
  await connection();
  const { db, sessionId, rateLimitRuns, judgeBypass } =
    await resolveOrCreateSandboxSession(request);

  const [sessionShipments, buyers, runs] = await Promise.all([
    db.select().from(shipments).where(eq(shipments.sessionId, sessionId)),
    db.select().from(secondaryBuyers),
    db
      .select()
      .from(crisisRuns)
      .where(eq(crisisRuns.sessionId, sessionId))
      .orderBy(desc(crisisRuns.createdAt))
      .limit(10),
  ]);

  const shipmentsWithLots = await Promise.all(
    sessionShipments.map(async (s) => {
      const lots = await db
        .select()
        .from(farmerLots)
        .where(eq(farmerLots.shipmentId, s.id));
      return {
        ...s,
        farmerCount: lots.length,
        farmerLots: lots,
      };
    })
  );

  // Preserve canonical 1-2-3 scenario order
  const orderMap: Record<string, number> = {
    pantura_cabai: 1,
    bekasi_tomat_qc: 2,
    cipali_tongkol_iot: 3,
  };
  shipmentsWithLots.sort(
    (a, b) => (orderMap[a.scenarioKey] ?? 99) - (orderMap[b.scenarioKey] ?? 99)
  );

  const response = NextResponse.json({
    sessionId,
    judgeBypass,
    rateLimitRuns,
    shipments: shipmentsWithLots,
    secondaryBuyers: buyers,
    recentRuns: runs,
  });

  response.headers.append("Set-Cookie", buildSessionCookieHeader(sessionId));
  return response;
}
