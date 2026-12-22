export type CommodityId = "cabai_rawit" | "tomat_segar" | "ikan_tongkol";
export type CargoMode = "ambient" | "iot_coldbox";
export type SpoilageRiskSeverity = "LOW" | "ELEVATED" | "CRITICAL" | "CATASTROPHIC";

export interface CommodityThermalProfile {
  id: CommodityId;
  name: string;
  category: "hortikultura" | "perikanan";
  refTempC: number;
  refShelfLifeHours: number;
  q10: number;
  ambientTarpOffsetC: number;
  referencePricePerKgIdr: number;
  priceSourceNote: string;
  retailRejectPct: number;
  safetyTotalLossPct: number;
}

/**
 * Calibrated FAO & IPB post-harvest respiration/spoilage parameters
 * paired with published Bapanas/PIHPS West Java reference price ranges.
 */
export const COMMODITY_PROFILES: Record<CommodityId, CommodityThermalProfile> = {
  cabai_rawit: {
    id: "cabai_rawit",
    name: "Cabai Rawit Merah",
    category: "hortikultura",
    refTempC: 10,
    refShelfLifeHours: 168,
    q10: 2.4,
    ambientTarpOffsetC: 4.5,
    referencePricePerKgIdr: 35000,
    priceSourceNote: "Referensi PIHPS/Bapanas Jabar (Rp 32.000–42.000/kg)",
    retailRejectPct: 28,
    safetyTotalLossPct: 68,
  },
  tomat_segar: {
    id: "tomat_segar",
    name: "Tomat Segar Grade A",
    category: "hortikultura",
    refTempC: 12,
    refShelfLifeHours: 144,
    q10: 2.2,
    ambientTarpOffsetC: 4.0,
    referencePricePerKgIdr: 24000,
    priceSourceNote: "Referensi PIHPS/Bapanas Lembang–Jabodetabek (Rp 20.000–28.000/kg)",
    retailRejectPct: 24,
    safetyTotalLossPct: 65,
  },
  ikan_tongkol: {
    id: "ikan_tongkol",
    name: "Ikan Tongkol Segar",
    category: "perikanan",
    refTempC: 2,
    refShelfLifeHours: 72,
    q10: 3.0,
    ambientTarpOffsetC: 2.5,
    referencePricePerKgIdr: 45000,
    priceSourceNote: "Referensi KKP/PIHPS Pesisir Pantura–Jabodetabek (Rp 42.000–52.000/kg)",
    retailRejectPct: 18,
    safetyTotalLossPct: 48,
  },
};

export interface SpoilageCurvePoint {
  hour: number;
  spoilagePct: number;
  remainingValueIdr: number;
  cumulativeLossIdr: number;
  exceedsRetailThreshold: boolean;
}

export interface SpoilageInput {
  commodity: CommodityId;
  cargoMode: CargoMode;
  ambientTempC: number;
  iotBoxTempC?: number | null;
  priorSpoilagePct?: number;
  originalRemainingEtaHours?: number;
  delayHours: number;
  tonnageKg: number;
  baselineValueIdr: number;
  /** Optional structural rejection penalty on do-nothing path (e.g. 30% cosmetic QC return). */
  doNothingRejectionPenaltyPct?: number;
}

export interface SpoilageResult {
  commodity: CommodityId;
  commodityName: string;
  cargoMode: CargoMode;
  effectiveCargoTempC: number;
  q10Factor: number;
  baseRatePctPerHour: number;
  hourlyDecayRatePct: number;
  priorSpoilagePct: number;
  totalDoNothingHours: number;
  projectedSpoilagePct: number;
  remainingSellableHoursToRetailLimit: number;
  remainingHoursToTotalLoss: number;
  baselineDoNothingValueIdr: number;
  baselineLossIdr: number;
  lossPerHourIdr: number;
  riskSeverity: SpoilageRiskSeverity;
  spoilageCurve: SpoilageCurvePoint[];
}

export function resolveEffectiveCargoTempC(
  commodity: CommodityId,
  cargoMode: CargoMode,
  ambientTempC: number,
  iotBoxTempC?: number | null
): number {
  const profile = COMMODITY_PROFILES[commodity];
  if (cargoMode === "iot_coldbox" && typeof iotBoxTempC === "number") {
    return Number(iotBoxTempC.toFixed(1));
  }
  return Number((ambientTempC + profile.ambientTarpOffsetC).toFixed(1));
}

export function computeHourlyDecayRatePct(
  commodity: CommodityId,
  effectiveCargoTempC: number
): {
  q10Factor: number;
  baseRatePctPerHour: number;
  hourlyDecayRatePct: number;
} {
  const profile = COMMODITY_PROFILES[commodity];
  const q10Factor = Math.pow(
    profile.q10,
    (effectiveCargoTempC - profile.refTempC) / 10
  );
  const baseRatePctPerHour = 100 / profile.refShelfLifeHours;
  const hourlyDecayRatePct = baseRatePctPerHour * q10Factor;

  return {
    q10Factor: Number(q10Factor.toFixed(3)),
    baseRatePctPerHour: Number(baseRatePctPerHour.toFixed(4)),
    hourlyDecayRatePct: Number(hourlyDecayRatePct.toFixed(3)),
  };
}

export function calculateSpoilageAtHours(
  commodity: CommodityId,
  effectiveCargoTempC: number,
  priorSpoilagePct: number,
  additionalHours: number
): number {
  const { hourlyDecayRatePct } = computeHourlyDecayRatePct(
    commodity,
    effectiveCargoTempC
  );
  const clampedHours = Math.max(0, additionalHours);
  const totalPct = Math.min(100, Math.max(0, priorSpoilagePct) + hourlyDecayRatePct * clampedHours);
  return Number(totalPct.toFixed(2));
}

export function calculateQ10Spoilage(input: SpoilageInput): SpoilageResult {
  const profile = COMMODITY_PROFILES[input.commodity];
  const priorSpoilagePct = Math.max(0, Math.min(95, input.priorSpoilagePct ?? 3));
  const originalRemainingEtaHours = Math.max(0, input.originalRemainingEtaHours ?? 2);
  const delayHours = Math.max(0, input.delayHours);
  const totalDoNothingHours = Number((originalRemainingEtaHours + delayHours).toFixed(2));

  const effectiveCargoTempC = resolveEffectiveCargoTempC(
    input.commodity,
    input.cargoMode,
    input.ambientTempC,
    input.iotBoxTempC
  );

  const { q10Factor, baseRatePctPerHour, hourlyDecayRatePct } =
    computeHourlyDecayRatePct(input.commodity, effectiveCargoTempC);

  const projectedSpoilagePct = calculateSpoilageAtHours(
    input.commodity,
    effectiveCargoTempC,
    priorSpoilagePct,
    totalDoNothingHours
  );

  const rejectionPenaltyFraction = Math.max(
    0,
    Math.min(0.85, (input.doNothingRejectionPenaltyPct ?? 0) / 100)
  );

  // If thermal spoilage breaches the biological safety threshold (especially fish histamine),
  // remaining market value collapses sharply to industrial salvage (~15%).
  const effectiveSurvivingFraction =
    projectedSpoilagePct >= profile.safetyTotalLossPct
      ? Math.max(0, (1 - projectedSpoilagePct / 100) * 0.35)
      : Math.max(0, 1 - projectedSpoilagePct / 100);

  const baselineDoNothingValueIdr = Math.round(
    input.baselineValueIdr * effectiveSurvivingFraction * (1 - rejectionPenaltyFraction)
  );
  const baselineLossIdr = Math.max(0, input.baselineValueIdr - baselineDoNothingValueIdr);
  const lossPerHourIdr = Math.round((input.baselineValueIdr * hourlyDecayRatePct) / 100);

  const remainingSellableHoursToRetailLimit = Number(
    Math.max(0, (profile.retailRejectPct - priorSpoilagePct) / hourlyDecayRatePct).toFixed(2)
  );
  const remainingHoursToTotalLoss = Number(
    Math.max(0, (profile.safetyTotalLossPct - priorSpoilagePct) / hourlyDecayRatePct).toFixed(2)
  );

  let riskSeverity: SpoilageRiskSeverity = "LOW";
  if (projectedSpoilagePct >= profile.safetyTotalLossPct) {
    riskSeverity = "CATASTROPHIC";
  } else if (projectedSpoilagePct >= profile.retailRejectPct) {
    riskSeverity = "CRITICAL";
  } else if (projectedSpoilagePct >= profile.retailRejectPct * 0.6) {
    riskSeverity = "ELEVATED";
  }

  const horizonHours = Math.max(12, Math.min(24, Math.ceil(totalDoNothingHours + 4)));
  const spoilageCurve: SpoilageCurvePoint[] = [];

  for (let hour = 0; hour <= horizonHours; hour += 1) {
    const pct = calculateSpoilageAtHours(
      input.commodity,
      effectiveCargoTempC,
      priorSpoilagePct,
      hour
    );
    const survive =
      pct >= profile.safetyTotalLossPct
        ? Math.max(0, (1 - pct / 100) * 0.35)
        : Math.max(0, 1 - pct / 100);
    const remainingValueIdr = Math.round(
      input.baselineValueIdr * survive * (1 - rejectionPenaltyFraction)
    );
    spoilageCurve.push({
      hour,
      spoilagePct: pct,
      remainingValueIdr,
      cumulativeLossIdr: Math.max(0, input.baselineValueIdr - remainingValueIdr),
      exceedsRetailThreshold: pct >= profile.retailRejectPct,
    });
  }

  return {
    commodity: input.commodity,
    commodityName: profile.name,
    cargoMode: input.cargoMode,
    effectiveCargoTempC,
    q10Factor,
    baseRatePctPerHour,
    hourlyDecayRatePct,
    priorSpoilagePct,
    totalDoNothingHours,
    projectedSpoilagePct,
    remainingSellableHoursToRetailLimit,
    remainingHoursToTotalLoss,
    baselineDoNothingValueIdr,
    baselineLossIdr,
    lossPerHourIdr,
    riskSeverity,
    spoilageCurve,
  };
}
