import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDbForTests, ensureDbReady } from "./index";
import { farmerLots, secondaryBuyers, shipments } from "./schema";
import { provisionSandboxSession, resetSandboxSession } from "./seed";
import { SEED_SCENARIOS, SEED_SECONDARY_BUYERS } from "./seed-data";

describe("PostgreSQL / PGlite Bootstrap & Corridor Seeding", () => {
  afterAll(async () => {
    await closeDbForTests();
  });

  it("bootstraps all 7 tables and idempotently seeds 14 corridor secondary buyers", async () => {
    const { db, driver } = await ensureDbReady();
    expect(driver).toBe("pglite");

    const buyers = await db.select().from(secondaryBuyers);
    expect(buyers.length).toBe(SEED_SECONDARY_BUYERS.length);
    expect(buyers.length).toBe(14);
  });

  it("provisions isolated UUID sandbox sessions with 3 shipments and 39 farmer lots", async () => {
    const { db } = await ensureDbReady();
    const { sessionId, shipmentCount, farmerLotCount } =
      await provisionSandboxSession(db);

    expect(shipmentCount).toBe(3);
    expect(farmerLotCount).toBe(39);

    const sessionShipments = await db
      .select()
      .from(shipments)
      .where(eq(shipments.sessionId, sessionId));
    expect(sessionShipments.length).toBe(3);

    for (const scenario of SEED_SCENARIOS) {
      const shipmentId = `${sessionId}:${scenario.scenarioKey}`;
      const lots = await db
        .select()
        .from(farmerLots)
        .where(eq(farmerLots.shipmentId, shipmentId));
      expect(lots.length).toBe(scenario.farmerLots.length);
      const totalKg = lots.reduce((sum, lot) => sum + lot.weightKg, 0);
      expect(totalKg).toBe(scenario.tonnageKg);
    }

    // Resetting the sandbox cleanly restores 3 shipments & 39 farmer lots
    const resetRes = await resetSandboxSession(db, sessionId);
    expect(resetRes.shipmentCount).toBe(3);
    expect(resetRes.farmerLotCount).toBe(39);
  });
});
