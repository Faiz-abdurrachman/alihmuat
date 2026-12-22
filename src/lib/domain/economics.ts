import {
  addHoursWib,
  computeDockWaitHours,
  formatHourWib,
} from "./geo";
import {
  COMMODITY_PROFILES,
  calculateSpoilageAtHours,
  type CommodityId,
} from "./spoilage";

export type BuyerType = "pasar_induk" | "pabrik_olahan" | "cold_hub" | "horeca";

export interface SecondaryBuyerCandidate {
  id: string;
  name: string;
  type: BuyerType;
  lat: number;
  lng: number;
  openHour: number;
  closeHour: number;
  maxTonnageKg: number;
  acceptedCommodities: CommodityId[];
  priceFactor: number;
  gradeDiscountPct: number;
  storageFeeIdr: number;
  address: string;
  contactName: string;
  contactPhone: string;
  notes?: string;
}

export type CriticFlagCode =
  | "DOCK_CLOSED_ON_ARRIVAL"
  | "CAPACITY_EXCEEDED"
  | "NEGATIVE_NET_DELTA"
  | "CRITICAL_THERMAL_EXPOSURE"
  | "FUEL_CAP_EXCEEDED";

export type CriticSeverity = "MEDIUM" | "HIGH" | "BLOCKER";

export interface DeterministicCriticFlag {
  code: CriticFlagCode;
  severity: CriticSeverity;
  summaryId: string;
  metricImpactIdr: number;
}

export interface BuyerOptionEvaluationInput {
  buyer: SecondaryBuyerCandidate;
  commodity: CommodityId;
  tonnageKg: number;
  effectiveCargoTempC: number;
  priorSpoilagePct: number;
  baselineDoNothingValueIdr: number;
  currentHourWib: number;
  routeDistanceKm: number;
  routeDurationHours: number;
  routeSource: "osrm_live" | "corridor_route_fallback";
  routeGeometry: [number, number][];
  contractPenaltyIdr?: number;
  maxExtraFuelIdr?: number | null;
}

export interface BuyerOptionEvaluation {
  buyerId: string;
  buyerName: string;
  buyerType: BuyerType;
  address: string;
  contactName: string;
  contactPhone: string;
  lat: number;
  lng: number;
  openHour: number;
  closeHour: number;
  routeDistanceKm: number;
  routeDurationHours: number;
  routeSource: "osrm_live" | "corridor_route_fallback";
  routeGeometry: [number, number][];
  arrivalHourWib: number;
  arrivalLabelWib: string;
  isOpenOnArrival: boolean;
  dockWaitHours: number;
  effectiveUnloadLabelWib: string;
  totalRerouteHours: number;
  spoilageAtArrivalPct: number;
  spoilageAtUnloadPct: number;
  extraWaitSpoilagePct: number;
  extraWaitLossIdr: number;
  sellableWeightKg: number;
  effectivePricePerKgIdr: number;
  grossSalvageIdr: number;
  fuelCostIdr: number;
  storageFeeIdr: number;
  handlingFeeIdr: number;
  rerouteLogisticsCostIdr: number;
  contractPenaltyIdr: number;
  netRecoveryIdr: number;
  deltaVsDoNothingIdr: number;
  capacityFit: boolean;
  deterministicFlags: DeterministicCriticFlag[];
  hasBlocker: boolean;
  recommendationScore: number;
}

const FUEL_AND_TOLL_IDR_PER_KM = 4800;
const HANDLING_IDR_PER_KG = 250;

export function evaluateBuyerOption(
  input: BuyerOptionEvaluationInput
): BuyerOptionEvaluation {
  const profile = COMMODITY_PROFILES[input.commodity];
  const { buyer } = input;

  const arrivalHourWib = addHoursWib(input.currentHourWib, input.routeDurationHours);
  const dockEval = computeDockWaitHours(arrivalHourWib, buyer.openHour, buyer.closeHour);
  const totalRerouteHours = Number(
    (input.routeDurationHours + dockEval.waitHours).toFixed(2)
  );

  const spoilageAtArrivalPct = calculateSpoilageAtHours(
    input.commodity,
    input.effectiveCargoTempC,
    input.priorSpoilagePct,
    input.routeDurationHours
  );
  const spoilageAtUnloadPct = calculateSpoilageAtHours(
    input.commodity,
    input.effectiveCargoTempC,
    input.priorSpoilagePct,
    totalRerouteHours
  );
  const extraWaitSpoilagePct = Number(
    Math.max(0, spoilageAtUnloadPct - spoilageAtArrivalPct).toFixed(2)
  );

  const effectivePricePerKgIdr = Math.round(
    profile.referencePricePerKgIdr *
      buyer.priceFactor *
      (1 - buyer.gradeDiscountPct / 100)
  );

  const sellableAtArrivalKg = Math.max(
    0,
    Math.round(input.tonnageKg * (1 - spoilageAtArrivalPct / 100))
  );
  const sellableWeightKg = Math.max(
    0,
    Math.round(input.tonnageKg * (1 - spoilageAtUnloadPct / 100))
  );

  const grossAtArrivalIdr = sellableAtArrivalKg * effectivePricePerKgIdr;
  const grossSalvageIdr = sellableWeightKg * effectivePricePerKgIdr;
  const extraWaitLossIdr = Math.max(0, grossAtArrivalIdr - grossSalvageIdr);

  const fuelCostIdr = Math.round(input.routeDistanceKm * FUEL_AND_TOLL_IDR_PER_KM);
  const handlingFeeIdr = Math.round(input.tonnageKg * HANDLING_IDR_PER_KG);
  const storageFeeIdr = Math.max(0, Math.round(buyer.storageFeeIdr));
  const rerouteLogisticsCostIdr = fuelCostIdr + handlingFeeIdr + storageFeeIdr;
  const contractPenaltyIdr = Math.max(0, Math.round(input.contractPenaltyIdr ?? 0));

  const netRecoveryIdr = Math.max(
    0,
    grossSalvageIdr - rerouteLogisticsCostIdr - contractPenaltyIdr
  );
  const deltaVsDoNothingIdr = netRecoveryIdr - input.baselineDoNothingValueIdr;
  const capacityFit = input.tonnageKg <= buyer.maxTonnageKg;

  const deterministicFlags: DeterministicCriticFlag[] = [];

  if (!dockEval.isOpenOnArrival) {
    deterministicFlags.push({
      code: "DOCK_CLOSED_ON_ARRIVAL",
      severity: dockEval.waitHours >= 2 ? "HIGH" : "MEDIUM",
      summaryId: `Dermaga bongkar ${buyer.name} baru buka ${formatHourWib(buyer.openHour)}; truk tiba ${formatHourWib(arrivalHourWib)} sehingga wajib antre ${dockEval.waitHours} jam (+${extraWaitSpoilagePct}% susut panas, -Rp ${extraWaitLossIdr.toLocaleString("id-ID")}).`,
      metricImpactIdr: extraWaitLossIdr,
    });
  }

  if (!capacityFit) {
    deterministicFlags.push({
      code: "CAPACITY_EXCEEDED",
      severity: "BLOCKER",
      summaryId: `Muatan ${input.tonnageKg.toLocaleString("id-ID")} kg melebihi kapasitas maksimal ${buyer.name} (${buyer.maxTonnageKg.toLocaleString("id-ID")} kg).`,
      metricImpactIdr: netRecoveryIdr,
    });
  }

  if (deltaVsDoNothingIdr <= 0) {
    deterministicFlags.push({
      code: "NEGATIVE_NET_DELTA",
      severity: "BLOCKER",
      summaryId: `Nilai bersih pengalihan tidak lebih baik dibanding skenario tunggu (selisih Rp ${deltaVsDoNothingIdr.toLocaleString("id-ID")}).`,
      metricImpactIdr: Math.abs(deltaVsDoNothingIdr),
    });
  }

  if (spoilageAtUnloadPct >= profile.safetyTotalLossPct) {
    deterministicFlags.push({
      code: "CRITICAL_THERMAL_EXPOSURE",
      severity: "HIGH",
      summaryId: `Susut saat bongkar (${spoilageAtUnloadPct}%) menembus ambang batas aman pangan ${profile.name} (${profile.safetyTotalLossPct}%).`,
      metricImpactIdr: Math.round(grossSalvageIdr * 0.5),
    });
  }

  if (
    typeof input.maxExtraFuelIdr === "number" &&
    input.maxExtraFuelIdr > 0 &&
    rerouteLogisticsCostIdr > input.maxExtraFuelIdr
  ) {
    deterministicFlags.push({
      code: "FUEL_CAP_EXCEEDED",
      severity: "HIGH",
      summaryId: `Biaya logistik alih muat (Rp ${rerouteLogisticsCostIdr.toLocaleString("id-ID")}) melampaui batas operator (Rp ${input.maxExtraFuelIdr.toLocaleString("id-ID")}).`,
      metricImpactIdr: rerouteLogisticsCostIdr - input.maxExtraFuelIdr,
    });
  }

  const hasBlocker = deterministicFlags.some((f) => f.severity === "BLOCKER");

  // Ranking score balances net recovery, operational immediacy (penalizing dock waiting),
  // and blocker disqualification so the safest profitable route ranks highest.
  const waitPenaltyIdr = dockEval.waitHours * 1_500_000;
  const highFlagPenaltyIdr =
    deterministicFlags.filter((f) => f.severity === "HIGH").length * 2_500_000;
  const blockerPenalty = hasBlocker ? 1_000_000_000 : 0;
  const recommendationScore =
    netRecoveryIdr - waitPenaltyIdr - highFlagPenaltyIdr - blockerPenalty;

  return {
    buyerId: buyer.id,
    buyerName: buyer.name,
    buyerType: buyer.type,
    address: buyer.address,
    contactName: buyer.contactName,
    contactPhone: buyer.contactPhone,
    lat: buyer.lat,
    lng: buyer.lng,
    openHour: buyer.openHour,
    closeHour: buyer.closeHour,
    routeDistanceKm: input.routeDistanceKm,
    routeDurationHours: input.routeDurationHours,
    routeSource: input.routeSource,
    routeGeometry: input.routeGeometry,
    arrivalHourWib,
    arrivalLabelWib: formatHourWib(arrivalHourWib),
    isOpenOnArrival: dockEval.isOpenOnArrival,
    dockWaitHours: dockEval.waitHours,
    effectiveUnloadLabelWib: formatHourWib(dockEval.effectiveUnloadHourWib),
    totalRerouteHours,
    spoilageAtArrivalPct,
    spoilageAtUnloadPct,
    extraWaitSpoilagePct,
    extraWaitLossIdr,
    sellableWeightKg,
    effectivePricePerKgIdr,
    grossSalvageIdr,
    fuelCostIdr,
    storageFeeIdr,
    handlingFeeIdr,
    rerouteLogisticsCostIdr,
    contractPenaltyIdr,
    netRecoveryIdr,
    deltaVsDoNothingIdr,
    capacityFit,
    deterministicFlags,
    hasBlocker,
    recommendationScore,
  };
}

export interface FarmerLotInput {
  id: string;
  farmerName: string;
  village: string;
  weightKg: number;
}

export interface FarmerPayoutLine {
  lotId: string;
  farmerName: string;
  village: string;
  weightKg: number;
  sharePct: number;
  payoutIdr: number;
  baselinePayoutIdr: number;
  savedIdr: number;
}

export interface FarmerSplitSummary {
  totalWeightKg: number;
  totalNetRecoveryIdr: number;
  totalBaselineIdr: number;
  totalSavedIdr: number;
  lines: FarmerPayoutLine[];
}

/**
 * Exact integer Rupiah allocation using Largest Remainder (Hamilton) apportionment.
 * Guarantees SUM(allocations) === totalAmountIdr down to the exact Rp 1.
 */
function apportionExactInteger(
  lots: FarmerLotInput[],
  totalWeightKg: number,
  totalAmountIdr: number
): Map<string, number> {
  const safeTotal = Math.max(0, Math.round(totalAmountIdr));
  const allocations = new Map<string, number>();

  if (lots.length === 0 || totalWeightKg <= 0) {
    for (const lot of lots) {
      allocations.set(lot.id, 0);
    }
    return allocations;
  }

  const rawItems = lots.map((lot) => {
    const exact = (safeTotal * lot.weightKg) / totalWeightKg;
    const floored = Math.floor(exact);
    return {
      id: lot.id,
      weightKg: lot.weightKg,
      floored,
      remainder: exact - floored,
    };
  });

  let remainderPool = safeTotal - rawItems.reduce((acc, item) => acc + item.floored, 0);

  const sortedForRemainder = [...rawItems].sort((a, b) => {
    if (b.remainder !== a.remainder) return b.remainder - a.remainder;
    if (b.weightKg !== a.weightKg) return b.weightKg - a.weightKg;
    return a.id.localeCompare(b.id);
  });

  for (const item of rawItems) {
    allocations.set(item.id, item.floored);
  }

  for (let i = 0; i < sortedForRemainder.length && remainderPool > 0; i += 1) {
    const target = sortedForRemainder[i];
    allocations.set(target.id, (allocations.get(target.id) ?? 0) + 1);
    remainderPool -= 1;
  }

  return allocations;
}

export function calculateFarmerSplits(
  lots: FarmerLotInput[],
  netRecoveryIdr: number,
  baselineDoNothingValueIdr: number
): FarmerSplitSummary {
  const totalWeightKg = lots.reduce((sum, lot) => sum + lot.weightKg, 0);
  const safeNetRecovery = Math.max(0, Math.round(netRecoveryIdr));
  const safeBaseline = Math.max(0, Math.round(baselineDoNothingValueIdr));

  const rerouteMap = apportionExactInteger(lots, totalWeightKg, safeNetRecovery);
  const baselineMap = apportionExactInteger(lots, totalWeightKg, safeBaseline);

  const lines: FarmerPayoutLine[] = lots.map((lot) => {
    const payoutIdr = rerouteMap.get(lot.id) ?? 0;
    const baselinePayoutIdr = baselineMap.get(lot.id) ?? 0;
    const sharePct =
      totalWeightKg > 0 ? Number(((lot.weightKg / totalWeightKg) * 100).toFixed(2)) : 0;

    return {
      lotId: lot.id,
      farmerName: lot.farmerName,
      village: lot.village,
      weightKg: lot.weightKg,
      sharePct,
      payoutIdr,
      baselinePayoutIdr,
      savedIdr: payoutIdr - baselinePayoutIdr,
    };
  });

  return {
    totalWeightKg,
    totalNetRecoveryIdr: safeNetRecovery,
    totalBaselineIdr: safeBaseline,
    totalSavedIdr: safeNetRecovery - safeBaseline,
    lines,
  };
}
