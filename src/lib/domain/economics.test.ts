import { describe, expect, it } from "vitest";
import { SEED_SCENARIOS, SEED_SECONDARY_BUYERS } from "@/db/seed-data";
import { computeDockWaitHours } from "./geo";
import { calculateFarmerSplits, evaluateBuyerOption } from "./economics";
import { calculateQ10Spoilage } from "./spoilage";

describe("WIB Dock Operating Windows & Deterministic Economics Engine", () => {
  it("computes dock waiting hours accurately across daytime, 24h, and overnight Pasar Induk windows", () => {
    // Daytime factory 07:00-17:00, arriving 03:30 WIB -> 3.5h wait
    const daytimeClosed = computeDockWaitHours(3.5, 7, 17);
    expect(daytimeClosed.isOpenOnArrival).toBe(false);
    expect(daytimeClosed.waitHours).toBe(3.5);
    expect(daytimeClosed.effectiveUnloadHourWib).toBe(7);

    // Overnight Pasar Induk 22:00-12:00, arriving 03:30 WIB -> OPEN immediately
    const overnightOpen = computeDockWaitHours(3.5, 22, 12);
    expect(overnightOpen.isOpenOnArrival).toBe(true);
    expect(overnightOpen.waitHours).toBe(0);

    // Overnight Pasar Induk 22:00-12:00, arriving 15:00 WIB -> 7h wait until 22:00
    const overnightClosed = computeDockWaitHours(15, 22, 12);
    expect(overnightClosed.isOpenOnArrival).toBe(false);
    expect(overnightClosed.waitHours).toBe(7);

    // 24h Cold Hub 00:00-24:00 -> always open
    const hub24h = computeDockWaitHours(2.75, 0, 24);
    expect(hub24h.isOpenOnArrival).toBe(true);
    expect(hub24h.waitHours).toBe(0);
  });

  it("deterministically triggers DOCK_CLOSED_ON_ARRIVAL when arriving before factory 07:00 WIB opening", () => {
    const factory = SEED_SECONDARY_BUYERS.find(
      (b) => b.id === "pabrik-sambal-karawang"
    );
    expect(factory).toBeDefined();

    const spoilage = calculateQ10Spoilage({
      commodity: "cabai_rawit",
      cargoMode: "ambient",
      ambientTempC: 31,
      priorSpoilagePct: 3.5,
      originalRemainingEtaHours: 2,
      delayHours: 7,
      tonnageKg: 3000,
      baselineValueIdr: 105_000_000,
    });

    const evaluation = evaluateBuyerOption({
      buyer: factory!,
      commodity: "cabai_rawit",
      tonnageKg: 3000,
      effectiveCargoTempC: spoilage.effectiveCargoTempC,
      priorSpoilagePct: 3.5,
      baselineDoNothingValueIdr: spoilage.baselineDoNothingValueIdr,
      currentHourWib: 3.0,
      routeDistanceKm: 28,
      routeDurationHours: 0.75,
      routeSource: "corridor_route_fallback",
      routeGeometry: [
        [-6.4045, 107.4488],
        [-6.3227, 107.3376],
      ],
    });

    expect(evaluation.isOpenOnArrival).toBe(false);
    expect(evaluation.dockWaitHours).toBeCloseTo(3.25, 2);
    expect(evaluation.extraWaitSpoilagePct).toBeGreaterThan(15);
    expect(evaluation.extraWaitLossIdr).toBeGreaterThan(10_000_000);
    expect(
      evaluation.deterministicFlags.some((f) => f.code === "DOCK_CLOSED_ON_ARRIVAL")
    ).toBe(true);
  });

  it("flags CAPACITY_EXCEEDED as BLOCKER when shipment exceeds buyer maxTonnageKg", () => {
    const smallHoreca = SEED_SECONDARY_BUYERS.find(
      (b) => b.id === "horeca-bekasi-katering"
    );
    expect(smallHoreca).toBeDefined();

    const evaluation = evaluateBuyerOption({
      buyer: smallHoreca!,
      commodity: "cabai_rawit",
      tonnageKg: 3000, // exceeds 2,500 kg max
      effectiveCargoTempC: 35.5,
      priorSpoilagePct: 3.5,
      baselineDoNothingValueIdr: 45_000_000,
      currentHourWib: 3.0,
      routeDistanceKm: 42,
      routeDurationHours: 1.0,
      routeSource: "corridor_route_fallback",
      routeGeometry: [],
    });

    expect(evaluation.capacityFit).toBe(false);
    expect(evaluation.hasBlocker).toBe(true);
    expect(
      evaluation.deterministicFlags.some(
        (f) => f.code === "CAPACITY_EXCEEDED" && f.severity === "BLOCKER"
      )
    ).toBe(true);
  });

  it("enforces FUEL_CAP_EXCEEDED when operator specifies a tight maxExtraFuelIdr constraint", () => {
    const pasar = SEED_SECONDARY_BUYERS.find(
      (b) => b.id === "pasar-induk-cibitung"
    );
    expect(pasar).toBeDefined();

    const evaluation = evaluateBuyerOption({
      buyer: pasar!,
      commodity: "cabai_rawit",
      tonnageKg: 3000,
      effectiveCargoTempC: 35.5,
      priorSpoilagePct: 3.5,
      baselineDoNothingValueIdr: 45_000_000,
      currentHourWib: 3.0,
      routeDistanceKm: 60,
      routeDurationHours: 1.3,
      routeSource: "corridor_route_fallback",
      routeGeometry: [],
      maxExtraFuelIdr: 500_000,
    });

    expect(
      evaluation.deterministicFlags.some((f) => f.code === "FUEL_CAP_EXCEEDED")
    ).toBe(true);
  });

  it("apportions exact-integer Rupiah farmer splits with zero rounding drift across all 3 scenarios", () => {
    const awkwardTargets = [77_777_777, 41_123_459, 53_888_881];

    for (let i = 0; i < SEED_SCENARIOS.length; i += 1) {
      const scenario = SEED_SCENARIOS[i];
      const lots = scenario.farmerLots.map((lot, idx) => ({
        id: `lot-${idx + 1}`,
        farmerName: lot.farmerName,
        village: lot.village,
        weightKg: lot.weightKg,
      }));

      const targetNet = awkwardTargets[i];
      const baseline = Math.round(targetNet * 0.57) + 3;
      const split = calculateFarmerSplits(lots, targetNet, baseline);

      const sumWeight = split.lines.reduce((s, l) => s + l.weightKg, 0);
      const sumPayout = split.lines.reduce((s, l) => s + l.payoutIdr, 0);
      const sumBaseline = split.lines.reduce((s, l) => s + l.baselinePayoutIdr, 0);
      const sumSaved = split.lines.reduce((s, l) => s + l.savedIdr, 0);

      expect(sumWeight).toBe(scenario.tonnageKg);
      expect(sumPayout).toBe(targetNet);
      expect(sumBaseline).toBe(baseline);
      expect(sumSaved).toBe(targetNet - baseline);

      for (const line of split.lines) {
        expect(Number.isInteger(line.payoutIdr)).toBe(true);
        expect(Number.isInteger(line.baselinePayoutIdr)).toBe(true);
        expect(line.savedIdr).toBe(line.payoutIdr - line.baselinePayoutIdr);
      }
    }
  });
});
