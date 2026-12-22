import { describe, expect, it } from "vitest";
import {
  COMMODITY_PROFILES,
  calculateQ10Spoilage,
  calculateSpoilageAtHours,
  resolveEffectiveCargoTempC,
} from "./spoilage";

describe("Q10 Post-Harvest Thermal Spoilage Engine", () => {
  it("applies ambient tarpaulin heat offset for non-refrigerated trucks", () => {
    const temp = resolveEffectiveCargoTempC("cabai_rawit", "ambient", 31);
    expect(temp).toBe(35.5);
  });

  it("uses direct IoT sensor temperature when cargoMode is iot_coldbox", () => {
    const temp = resolveEffectiveCargoTempC("ikan_tongkol", "iot_coldbox", 32, 18);
    expect(temp).toBe(18);
  });

  it("computes realistic critical decay for Scenario 1 (Cabai Rawit 3 ton, 31C ambient, 7h delay)", () => {
    const res = calculateQ10Spoilage({
      commodity: "cabai_rawit",
      cargoMode: "ambient",
      ambientTempC: 31,
      priorSpoilagePct: 3.5,
      originalRemainingEtaHours: 2,
      delayHours: 7,
      tonnageKg: 3000,
      baselineValueIdr: 105_000_000,
    });

    expect(res.effectiveCargoTempC).toBe(35.5);
    expect(res.q10Factor).toBeGreaterThan(9.0);
    expect(res.hourlyDecayRatePct).toBeGreaterThan(5.0);
    expect(res.projectedSpoilagePct).toBeGreaterThan(45);
    expect(res.baselineLossIdr).toBeGreaterThan(45_000_000);
    expect(res.riskSeverity).toBe("CRITICAL");
    expect(res.spoilageCurve.length).toBeGreaterThanOrEqual(13);
    expect(res.spoilageCurve[0]?.spoilagePct).toBe(3.5);
  });

  it("applies cosmetic QC rejection penalty on do-nothing path for Scenario 2 (Tomat Lembang)", () => {
    const withoutPenalty = calculateQ10Spoilage({
      commodity: "tomat_segar",
      cargoMode: "ambient",
      ambientTempC: 26.5,
      priorSpoilagePct: 6,
      originalRemainingEtaHours: 1,
      delayHours: 8,
      tonnageKg: 2000,
      baselineValueIdr: 48_000_000,
      doNothingRejectionPenaltyPct: 0,
    });
    const withPenalty = calculateQ10Spoilage({
      commodity: "tomat_segar",
      cargoMode: "ambient",
      ambientTempC: 26.5,
      priorSpoilagePct: 6,
      originalRemainingEtaHours: 1,
      delayHours: 8,
      tonnageKg: 2000,
      baselineValueIdr: 48_000_000,
      doNothingRejectionPenaltyPct: 30,
    });

    expect(withPenalty.baselineDoNothingValueIdr).toBeLessThan(
      withoutPenalty.baselineDoNothingValueIdr
    );
    expect(withPenalty.baselineLossIdr).toBeGreaterThan(withoutPenalty.baselineLossIdr);
  });

  it("escalates Scenario 3 (Ikan Tongkol IoT failure 18C) to CATASTROPHIC spoilage under 5.5h delay", () => {
    const res = calculateQ10Spoilage({
      commodity: "ikan_tongkol",
      cargoMode: "iot_coldbox",
      ambientTempC: 29,
      iotBoxTempC: 18,
      priorSpoilagePct: 5,
      originalRemainingEtaHours: 2,
      delayHours: 5.5,
      tonnageKg: 1500,
      baselineValueIdr: 67_500_000,
    });

    expect(res.effectiveCargoTempC).toBe(18);
    expect(res.hourlyDecayRatePct).toBeGreaterThan(7.5);
    expect(res.projectedSpoilagePct).toBeGreaterThanOrEqual(
      COMMODITY_PROFILES.ikan_tongkol.safetyTotalLossPct
    );
    expect(res.riskSeverity).toBe("CATASTROPHIC");
    expect(res.baselineLossIdr).toBeGreaterThan(50_000_000);
  });

  it("monotonically increases spoilage with temperature and clamps cleanly at 100%", () => {
    const cool = calculateSpoilageAtHours("cabai_rawit", 12, 3, 6);
    const warm = calculateSpoilageAtHours("cabai_rawit", 34, 3, 6);
    const extreme = calculateSpoilageAtHours("ikan_tongkol", 35, 10, 48);

    expect(warm).toBeGreaterThan(cool);
    expect(extreme).toBe(100);
  });
});
