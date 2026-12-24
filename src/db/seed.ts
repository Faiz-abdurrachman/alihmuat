import crypto from "node:crypto";
import { eq } from "drizzle-orm";
import { ensureDbReady, type AppDb } from "./index";
import { farmerLots, sandboxSessions, shipments } from "./schema";
import { SEED_SCENARIOS, SEED_SECONDARY_BUYERS } from "./seed-data";

const SESSION_TTL_HOURS = 72;

export async function provisionSandboxSession(
  db: AppDb,
  requestedSessionId?: string
): Promise<{
  sessionId: string;
  shipmentCount: number;
  farmerLotCount: number;
}> {
  const sessionId = requestedSessionId ?? crypto.randomUUID();
  const expiresAt = new Date(Date.now() + SESSION_TTL_HOURS * 3600 * 1000);

  const existing = await db
    .select()
    .from(sandboxSessions)
    .where(eq(sandboxSessions.id, sessionId));

  if (existing.length === 0) {
    await db.insert(sandboxSessions).values({
      id: sessionId,
      expiresAt,
      rateLimitRuns: 0,
    });
  }

  const shipmentRows = SEED_SCENARIOS.map((scenario) => ({
    id: `${sessionId}:${scenario.scenarioKey}`,
    sessionId,
    scenarioKey: scenario.scenarioKey,
    code: scenario.code,
    title: scenario.title,
    description: scenario.description,
    driverName: scenario.driverName,
    driverPhone: scenario.driverPhone,
    vehiclePlate: scenario.vehiclePlate,
    commodity: scenario.commodity,
    tonnageKg: scenario.tonnageKg,
    originName: scenario.originName,
    originLat: scenario.originLat,
    originLng: scenario.originLng,
    destName: scenario.destName,
    destLat: scenario.destLat,
    destLng: scenario.destLng,
    baselineValueIdr: scenario.baselineValueIdr,
    cargoMode: scenario.cargoMode,
    cargoTempC: scenario.cargoTempC,
    defaultTriggerType: scenario.defaultTriggerType,
    defaultTriggerLat: scenario.defaultTriggerLat,
    defaultTriggerLng: scenario.defaultTriggerLng,
    defaultTriggerLabel: scenario.defaultTriggerLabel,
    defaultDelayHours: scenario.defaultDelayHours,
    defaultHourWib: scenario.defaultHourWib,
    defaultPriorSpoilagePct: scenario.defaultPriorSpoilagePct,
    defaultQcPenaltyPct: scenario.defaultQcPenaltyPct,
    status: "IN_TRANSIT" as const,
  }));

  const farmerLotRows = SEED_SCENARIOS.flatMap((scenario) => {
    const shipmentId = `${sessionId}:${scenario.scenarioKey}`;
    return scenario.farmerLots.map((lot, idx) => ({
      id: `${shipmentId}:lot-${String(idx + 1).padStart(2, "0")}`,
      shipmentId,
      farmerName: lot.farmerName,
      village: lot.village,
      weightKg: lot.weightKg,
      sharePct: Number(((lot.weightKg / scenario.tonnageKg) * 100).toFixed(2)),
    }));
  });

  if (shipmentRows.length > 0) {
    await db
      .insert(shipments)
      .values(shipmentRows)
      .onConflictDoNothing({ target: shipments.id });
  }

  if (farmerLotRows.length > 0) {
    await db
      .insert(farmerLots)
      .values(farmerLotRows)
      .onConflictDoNothing({ target: farmerLots.id });
  }

  return {
    sessionId,
    shipmentCount: shipmentRows.length,
    farmerLotCount: farmerLotRows.length,
  };
}

export async function resetSandboxSession(
  db: AppDb,
  sessionId: string
): Promise<{ sessionId: string; shipmentCount: number; farmerLotCount: number }> {
  await db.delete(sandboxSessions).where(eq(sandboxSessions.id, sessionId));
  return provisionSandboxSession(db, sessionId);
}

const DEFAULT_CLI_SEED_SESSION_ID = "00000000-0000-4000-8000-000000002026";

async function runCliSeed(): Promise<void> {
  const { db, driver } = await ensureDbReady();
  const result = await provisionSandboxSession(db, DEFAULT_CLI_SEED_SESSION_ID);
  console.log(
    JSON.stringify(
      {
        status: "ok",
        driver,
        secondaryBuyersSeeded: SEED_SECONDARY_BUYERS.length,
        defaultSandboxSessionId: result.sessionId,
        shipmentsSeeded: result.shipmentCount,
        farmerLotsSeeded: result.farmerLotCount,
      },
      null,
      2
    )
  );
}

const isDirectExecution =
  typeof process !== "undefined" &&
  process.argv[1] &&
  process.argv[1].endsWith("seed.ts");

if (isDirectExecution) {
  runCliSeed()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error("Failed to seed AlihMuat database:", err);
      process.exit(1);
    });
}
