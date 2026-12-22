import { eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db";
import { farmerLots, secondaryBuyers } from "@/db/schema";
import {
  calculateFarmerSplits,
  evaluateBuyerOption,
  type BuyerOptionEvaluation,
  type FarmerSplitSummary,
  type SecondaryBuyerCandidate,
} from "@/lib/domain/economics";
import { estimateFallbackRoadRoute, formatHourWib } from "@/lib/domain/geo";
import {
  calculateQ10Spoilage,
  type CargoMode,
  type CommodityId,
  type SpoilageResult,
} from "@/lib/domain/spoilage";
import { runStructuredLlm, type LlmSource, type LlmTestHooks } from "./llm";

export interface ToolRuntimeOptions {
  forceWeatherFallback?: boolean;
  forceOsrmFallback?: boolean;
  llmTestHooks?: LlmTestHooks;
}

// TOOL 1: fetch_live_weather (Open-Meteo 3s timeout + corridor cache fallback)
export const FetchLiveWeatherInputSchema = z.object({
  lat: z.number().min(-11).max(6),
  lng: z.number().min(95).max(141),
  fallbackTempC: z.number().min(15).max(45).optional(),
});

export interface LiveWeatherOutput {
  temperatureC: number;
  relativeHumidityPct: number;
  precipitationMm: number;
  weatherCode: number;
  weatherLabelId: string;
  source: "open_meteo_live" | "corridor_weather_fallback";
  latencyMs: number;
}

function mapWmoWeatherCodeId(code: number): string {
  if (code === 0) return "Cerah";
  if (code <= 3) return "Berawan Sebagian";
  if (code <= 48) return "Berkabut / Lembap Tinggi";
  if (code <= 57) return "Gerimis Ringan";
  if (code <= 65) return "Hujan Sedang–Lebat";
  if (code <= 82) return "Hujan Deras Lokal";
  return "Badai Petir / Cuaca Ekstrem";
}

export async function fetchLiveWeatherTool(
  rawInput: z.infer<typeof FetchLiveWeatherInputSchema>,
  opts?: ToolRuntimeOptions
): Promise<LiveWeatherOutput> {
  const input = FetchLiveWeatherInputSchema.parse(rawInput);
  const start = Date.now();

  if (!opts?.forceWeatherFallback) {
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${input.lat.toFixed(
        4
      )}&longitude=${input.lng.toFixed(
        4
      )}&current=temperature_2m,relative_humidity_2m,precipitation,weather_code&timezone=Asia%2FJakarta`;

      const res = await fetch(url, {
        signal: AbortSignal.timeout(3000),
        headers: { Accept: "application/json" },
      });

      if (res.ok) {
        const json = (await res.json()) as {
          current?: {
            temperature_2m?: number;
            relative_humidity_2m?: number;
            precipitation?: number;
            weather_code?: number;
          };
        };
        if (json.current && typeof json.current.temperature_2m === "number") {
          const code = json.current.weather_code ?? 3;
          return {
            temperatureC: Number(json.current.temperature_2m.toFixed(1)),
            relativeHumidityPct: Math.round(json.current.relative_humidity_2m ?? 78),
            precipitationMm: Number((json.current.precipitation ?? 0).toFixed(1)),
            weatherCode: code,
            weatherLabelId: mapWmoWeatherCodeId(code),
            source: "open_meteo_live",
            latencyMs: Date.now() - start,
          };
        }
      }
    } catch {
      // Fallback handled cleanly below
    }
  }

  return {
    temperatureC: Number((input.fallbackTempC ?? 30.5).toFixed(1)),
    relativeHumidityPct: 82,
    precipitationMm: 6.4,
    weatherCode: 63,
    weatherLabelId: "Hujan Sedang–Lebat (Cache Koridor Jabar)",
    source: "corridor_weather_fallback",
    latencyMs: Date.now() - start,
  };
}

// TOOL 2: compute_osrm_route (OSRM 2.0s timeout + corridor fallback)
export const ComputeOsrmRouteInputSchema = z.object({
  fromLat: z.number(),
  fromLng: z.number(),
  toLat: z.number(),
  toLng: z.number(),
});

export interface OsrmRouteOutput {
  distanceKm: number;
  durationHours: number;
  geometry: [number, number][];
  source: "osrm_live" | "corridor_route_fallback";
  latencyMs: number;
}

export async function computeOsrmRouteTool(
  rawInput: z.infer<typeof ComputeOsrmRouteInputSchema>,
  opts?: ToolRuntimeOptions
): Promise<OsrmRouteOutput> {
  const input = ComputeOsrmRouteInputSchema.parse(rawInput);
  const start = Date.now();

  if (!opts?.forceOsrmFallback) {
    try {
      const url = `https://router.project-osrm.org/route/v1/driving/${input.fromLng},${input.fromLat};${input.toLng},${input.toLat}?overview=simplified&geometries=geojson`;
      const res = await fetch(url, {
        signal: AbortSignal.timeout(2000),
        headers: { Accept: "application/json" },
      });

      if (res.ok) {
        const json = (await res.json()) as {
          code?: string;
          routes?: Array<{
            distance: number;
            duration: number;
            geometry?: { coordinates?: [number, number][] };
          }>;
        };

        const route = json.routes?.[0];
        if (json.code === "Ok" && route) {
          const coords = route.geometry?.coordinates ?? [];
          const leafletGeometry: [number, number][] =
            coords.length >= 2
              ? coords.map(([lng, lat]) => [
                  Number(lat.toFixed(5)),
                  Number(lng.toFixed(5)),
                ])
              : [
                  [input.fromLat, input.fromLng],
                  [input.toLat, input.toLng],
                ];

          return {
            distanceKm: Number((route.distance / 1000).toFixed(1)),
            durationHours: Number(Math.max(0.15, route.duration / 3600).toFixed(2)),
            geometry: leafletGeometry,
            source: "osrm_live",
            latencyMs: Date.now() - start,
          };
        }
      }
    } catch {
      // Fallback handled cleanly below
    }
  }

  const fb = estimateFallbackRoadRoute(
    { lat: input.fromLat, lng: input.fromLng },
    { lat: input.toLat, lng: input.toLng }
  );

  return {
    distanceKm: fb.distanceKm,
    durationHours: fb.durationHours,
    geometry: fb.geometry,
    source: "corridor_route_fallback",
    latencyMs: Date.now() - start,
  };
}

// TOOL 3: calculate_q10_spoilage (Pure deterministic domain wrapper)
export const CalculateQ10SpoilageInputSchema = z.object({
  commodity: z.enum(["cabai_rawit", "tomat_segar", "ikan_tongkol"]),
  cargoMode: z.enum(["ambient", "iot_coldbox"]),
  ambientTempC: z.number().min(-10).max(55),
  iotBoxTempC: z.number().min(-25).max(50).nullable().optional(),
  priorSpoilagePct: z.number().min(0).max(95).optional(),
  originalRemainingEtaHours: z.number().min(0).max(48).optional(),
  delayHours: z.number().min(0).max(72),
  tonnageKg: z.number().positive(),
  baselineValueIdr: z.number().positive(),
  doNothingRejectionPenaltyPct: z.number().min(0).max(85).optional(),
});

export function calculateQ10SpoilageTool(
  rawInput: z.infer<typeof CalculateQ10SpoilageInputSchema>
): { result: SpoilageResult; latencyMs: number; source: "deterministic_domain" } {
  const start = Date.now();
  const input = CalculateQ10SpoilageInputSchema.parse(rawInput);
  const result = calculateQ10Spoilage({
    commodity: input.commodity as CommodityId,
    cargoMode: input.cargoMode as CargoMode,
    ambientTempC: input.ambientTempC,
    iotBoxTempC: input.iotBoxTempC,
    priorSpoilagePct: input.priorSpoilagePct,
    originalRemainingEtaHours: input.originalRemainingEtaHours,
    delayHours: input.delayHours,
    tonnageKg: input.tonnageKg,
    baselineValueIdr: input.baselineValueIdr,
    doNothingRejectionPenaltyPct: input.doNothingRejectionPenaltyPct,
  });

  return {
    result,
    latencyMs: Date.now() - start,
    source: "deterministic_domain",
  };
}

// TOOL 4: query_secondary_buyers (Postgres SQL + parallel OSRM + economics.ts)
export const QuerySecondaryBuyersInputSchema = z.object({
  lat: z.number(),
  lng: z.number(),
  commodity: z.enum(["cabai_rawit", "tomat_segar", "ikan_tongkol"]),
  tonnageKg: z.number().positive(),
  effectiveCargoTempC: z.number(),
  priorSpoilagePct: z.number(),
  baselineDoNothingValueIdr: z.number().nonnegative(),
  currentHourWib: z.number().min(0).max(24),
  excludeBuyerIds: z.array(z.string()).default([]),
  maxExtraFuelIdr: z.number().positive().nullable().optional(),
  requireImmediateUnload: z.boolean().optional(),
});

export interface RankedBuyerOption extends BuyerOptionEvaluation {
  optionLabel: "A" | "B" | "C";
}

export interface QuerySecondaryBuyersOutput {
  options: RankedBuyerOption[];
  totalEligibleInDb: number;
  excludedCount: number;
  osrmLiveCount: number;
  osrmFallbackCount: number;
  latencyMs: number;
  source: "postgres_sql";
}

export async function querySecondaryBuyersTool(
  db: AppDb,
  rawInput: z.infer<typeof QuerySecondaryBuyersInputSchema>,
  opts?: ToolRuntimeOptions
): Promise<QuerySecondaryBuyersOutput> {
  const start = Date.now();
  const input = QuerySecondaryBuyersInputSchema.parse(rawInput);

  const rows = await db.select().from(secondaryBuyers);
  const excludeSet = new Set(input.excludeBuyerIds);

  const matchingCommodity = rows.filter((row) =>
    row.acceptedCommodities.includes(input.commodity)
  );
  const eligibleRows = matchingCommodity.filter((row) => !excludeSet.has(row.id));

  // Compute routes to all eligible corridor buyers in parallel with 2.0s hard cap
  const routeResults = await Promise.allSettled(
    eligibleRows.map((buyer) =>
      computeOsrmRouteTool(
        {
          fromLat: input.lat,
          fromLng: input.lng,
          toLat: buyer.lat,
          toLng: buyer.lng,
        },
        opts
      )
    )
  );

  let osrmLiveCount = 0;
  let osrmFallbackCount = 0;

  const evaluations: BuyerOptionEvaluation[] = eligibleRows.map((row, idx) => {
    const settled = routeResults[idx];
    let route: OsrmRouteOutput;
    if (settled && settled.status === "fulfilled") {
      route = settled.value;
    } else {
      const fb = estimateFallbackRoadRoute(
        { lat: input.lat, lng: input.lng },
        { lat: row.lat, lng: row.lng }
      );
      route = {
        ...fb,
        source: "corridor_route_fallback",
        latencyMs: 0,
      };
    }

    if (route.source === "osrm_live") {
      osrmLiveCount += 1;
    } else {
      osrmFallbackCount += 1;
    }

    const candidate: SecondaryBuyerCandidate = {
      id: row.id,
      name: row.name,
      type: row.type,
      lat: row.lat,
      lng: row.lng,
      openHour: row.openHour,
      closeHour: row.closeHour,
      maxTonnageKg: row.maxTonnageKg,
      acceptedCommodities: row.acceptedCommodities,
      priceFactor: row.priceFactor,
      gradeDiscountPct: row.gradeDiscountPct,
      storageFeeIdr: row.storageFeeIdr,
      address: row.address,
      contactName: row.contactName,
      contactPhone: row.contactPhone,
      notes: row.notes,
    };

    return evaluateBuyerOption({
      buyer: candidate,
      commodity: input.commodity,
      tonnageKg: input.tonnageKg,
      effectiveCargoTempC: input.effectiveCargoTempC,
      priorSpoilagePct: input.priorSpoilagePct,
      baselineDoNothingValueIdr: input.baselineDoNothingValueIdr,
      currentHourWib: input.currentHourWib,
      routeDistanceKm: route.distanceKm,
      routeDurationHours: route.durationHours,
      routeSource: route.source,
      routeGeometry: route.geometry,
      maxExtraFuelIdr: input.maxExtraFuelIdr,
    });
  });

  // Optional operator filter for immediate unload only (during Partial Re-Plan)
  const filtered = input.requireImmediateUnload
    ? evaluations.filter((e) => e.isOpenOnArrival)
    : evaluations;

  const pool = filtered.length > 0 ? filtered : evaluations;

  const sortedByScore = [...pool].sort(
    (a, b) => b.recommendationScore - a.recommendationScore
  );

  // Pick top 3 options; if a high-nominal-price factory with a closed-dock trap exists
  // outside the top 2, keep it as Option C so the Adversarial Critic visibly exposes the trap!
  const chosen: BuyerOptionEvaluation[] = [];
  for (const item of sortedByScore) {
    if (chosen.length < 3) {
      chosen.push(item);
    }
  }

  if (!input.requireImmediateUnload && chosen.length === 3) {
    const hasClosedDockTrap = chosen.some((c) =>
      c.deterministicFlags.some((f) => f.code === "DOCK_CLOSED_ON_ARRIVAL")
    );
    if (!hasClosedDockTrap) {
      const closedTrap = sortedByScore
        .slice(3)
        .find(
          (c) =>
            !c.hasBlocker &&
            c.deterministicFlags.some((f) => f.code === "DOCK_CLOSED_ON_ARRIVAL")
        );
      if (closedTrap) {
        chosen[2] = closedTrap;
      }
    }
  }

  const labels: Array<"A" | "B" | "C"> = ["A", "B", "C"];
  const options: RankedBuyerOption[] = chosen.map((item, idx) => ({
    ...item,
    optionLabel: labels[idx] ?? "C",
  }));

  return {
    options,
    totalEligibleInDb: eligibleRows.length,
    excludedCount: matchingCommodity.length - eligibleRows.length,
    osrmLiveCount,
    osrmFallbackCount,
    latencyMs: Date.now() - start,
    source: "postgres_sql",
  };
}

// TOOL 5: calculate_farmer_splits (Postgres farmer_lots + exact-integer Rp)
export const CalculateFarmerSplitsInputSchema = z.object({
  shipmentId: z.string().min(1),
  netRecoveryIdr: z.number().nonnegative(),
  baselineDoNothingIdr: z.number().nonnegative(),
});

export async function calculateFarmerSplitsTool(
  db: AppDb,
  rawInput: z.infer<typeof CalculateFarmerSplitsInputSchema>
): Promise<{
  split: FarmerSplitSummary;
  latencyMs: number;
  source: "postgres_sql";
}> {
  const start = Date.now();
  const input = CalculateFarmerSplitsInputSchema.parse(rawInput);

  const lots = await db
    .select()
    .from(farmerLots)
    .where(eq(farmerLots.shipmentId, input.shipmentId));

  const split = calculateFarmerSplits(
    lots.map((l) => ({
      id: l.id,
      farmerName: l.farmerName,
      village: l.village,
      weightKg: l.weightKg,
    })),
    input.netRecoveryIdr,
    input.baselineDoNothingIdr
  );

  return {
    split,
    latencyMs: Date.now() - start,
    source: "postgres_sql",
  };
}

// TOOL 6: run_adversarial_critic (Deterministic hard rules + LLM stress-test)
export const AdversarialCriticSchema = z.object({
  verdict: z.enum([
    "PROCEED_WITH_RECOMMENDED",
    "CAUTION_REVIEW_FLAGS",
    "NO_SAFE_OPTION",
  ]),
  confidenceScore: z.number().min(0).max(100),
  headlineChallengeId: z
    .string()
    .describe(
      "Ringkasan 1-2 kalimat peringatan kritis dalam Bahasa Indonesia profesional untuk manajer operasional (BUKAN kode slug atau ID)."
    ),
  recommendedBuyerId: z
    .string()
    .describe("buyerId persis dari salah satu candidateOptions yang hasBlocker=false."),
  optionCritiques: z.array(
    z.object({
      optionLabel: z.enum(["A", "B", "C"]),
      buyerId: z.string(),
      status: z.enum(["APPROVED_SAFE", "WARNING_TRAP", "REJECTED_BLOCKER"]),
      critiqueId: z
        .string()
        .describe(
          "1 kalimat kritik operasional ringkas dalam Bahasa Indonesia (BUKAN kode slug)."
        ),
      riskTags: z.array(z.string()),
    })
  ),
  operatorChecklistId: z
    .array(z.string())
    .describe("Tepat 3 langkah cek lapangan singkat dalam Bahasa Indonesia."),
});

export type AdversarialCriticOutput = z.infer<typeof AdversarialCriticSchema> & {
  deterministicTrapCaught: boolean;
  llmSource: LlmSource;
  modelName: string;
  failoverTriggered: boolean;
  failoverReason?: string;
  tokensIn: number;
  tokensOut: number;
  estimatedCostIdr: number;
  latencyMs: number;
};

export async function runAdversarialCriticTool(
  input: {
    commodityName: string;
    tonnageKg: number;
    currentHourWib: number;
    spoilage: SpoilageResult;
    options: RankedBuyerOption[];
  },
  opts?: ToolRuntimeOptions
): Promise<AdversarialCriticOutput> {
  const start = Date.now();

  const nonBlockedOptions = input.options.filter((o) => !o.hasBlocker);
  const topSafeOption = nonBlockedOptions[0] ?? input.options[0];
  const anyDockTrap = input.options.find((o) =>
    o.deterministicFlags.some((f) => f.code === "DOCK_CLOSED_ON_ARRIVAL")
  );
  const anyHardFlag = input.options.some((o) => o.deterministicFlags.length > 0);

  const buildDeterministicFallback = (): z.infer<typeof AdversarialCriticSchema> => {
    const verdict =
      nonBlockedOptions.length === 0
        ? "NO_SAFE_OPTION"
        : anyHardFlag
          ? "CAUTION_REVIEW_FLAGS"
          : "PROCEED_WITH_RECOMMENDED";

    const headlineChallengeId = anyDockTrap
      ? `PERINGATAN KRITIKUS: ${anyDockTrap.buyerName} terlihat menarik secara harga, tetapi dermaga baru buka ${formatHourWib(anyDockTrap.openHour)} (antre ${anyDockTrap.dockWaitHours} jam → susut tambahan +${anyDockTrap.extraWaitSpoilagePct}%, rugi Rp ${anyDockTrap.extraWaitLossIdr.toLocaleString("id-ID")}). Pilih ${topSafeOption?.buyerName ?? "opsi aman"} yang bisa bongkar langsung.`
      : topSafeOption
        ? `Audit silang selesai: ${topSafeOption.buyerName} lolos seluruh uji jam buka, kapasitas ${input.tonnageKg.toLocaleString("id-ID")} kg, dan menyelamatkan +Rp ${topSafeOption.deltaVsDoNothingIdr.toLocaleString("id-ID")} dibanding menunggu di jalan.`
        : "Tidak ditemukan pembeli sekunder yang memenuhi batas kapasitas dan kelayakan margin.";

    return {
      verdict,
      confidenceScore: nonBlockedOptions.length === 0 ? 35 : anyDockTrap ? 91 : 88,
      headlineChallengeId,
      recommendedBuyerId: topSafeOption?.buyerId ?? "",
      optionCritiques: input.options.map((opt) => {
        const status = opt.hasBlocker
          ? "REJECTED_BLOCKER"
          : opt.deterministicFlags.length > 0
            ? "WARNING_TRAP"
            : "APPROVED_SAFE";

        const critiqueId =
          opt.deterministicFlags.length > 0
            ? opt.deterministicFlags.map((f) => f.summaryId).join(" ")
            : `Bongkar langsung pada ${opt.arrivalLabelWib} (kapasitas aman, susut tiba ${opt.spoilageAtUnloadPct}%, nilai bersih Rp ${opt.netRecoveryIdr.toLocaleString("id-ID")}).`;

        const riskTags =
          opt.deterministicFlags.length > 0
            ? opt.deterministicFlags.map((f) => f.code)
            : ["DOCK_OPEN_NOW", "CAPACITY_OK", "POSITIVE_MARGIN"];

        return {
          optionLabel: opt.optionLabel,
          buyerId: opt.buyerId,
          status,
          critiqueId,
          riskTags,
        };
      }),
      operatorChecklistId: [
        `Konfirmasi via telepon ke PIC ${topSafeOption?.contactName ?? "pembeli terpilih"} bahwa slot bongkar ${input.tonnageKg.toLocaleString("id-ID")} kg siap sebelum truk belok.`,
        "Pastikan sopir mengirim foto segel & kondisi muatan saat tiba di gerbang pembeli sekunder.",
        "Terbitkan Surat Jalan Revisi & Slip Bagi Hasil Petani agar tidak terjadi sengketa harga di tingkat koperasi.",
      ],
    };
  };

  const compactSummary = input.options.map((opt) => ({
    optionLabel: opt.optionLabel,
    buyerId: opt.buyerId,
    buyerName: opt.buyerName,
    type: opt.buyerType,
    arrivalLabelWib: opt.arrivalLabelWib,
    openHourWib: formatHourWib(opt.openHour),
    isOpenOnArrival: opt.isOpenOnArrival,
    dockWaitHours: opt.dockWaitHours,
    spoilageAtUnloadPct: opt.spoilageAtUnloadPct,
    extraWaitLossIdr: opt.extraWaitLossIdr,
    netRecoveryIdr: opt.netRecoveryIdr,
    deltaVsDoNothingIdr: opt.deltaVsDoNothingIdr,
    capacityFit: opt.capacityFit,
    hasBlocker: opt.hasBlocker,
    deterministicFlags: opt.deterministicFlags.map((f) => ({
      code: f.code,
      severity: f.severity,
      summaryId: f.summaryId,
    })),
  }));

  const llmRes = await runStructuredLlm({
    schema: AdversarialCriticSchema,
    system:
      "Anda adalah Adversarial Critic Agent pada sistem logistik pangan segar AlihMuat Indonesia. Tugas Anda MENYERANG dan menguji kelemahan opsi pengalihan muatan dari Agen 1–4 secara tegas, ringkas, dan faktual dalam Bahasa Indonesia. DILARANG mengubah angka Rupiah/persentase dari data deterministik dan DILARANG merekomendasikan opsi dengan hasBlocker=true.",
    prompt: JSON.stringify({
      commodity: input.commodityName,
      tonnageKg: input.tonnageKg,
      currentHourWib: formatHourWib(input.currentHourWib),
      effectiveCargoTempC: input.spoilage.effectiveCargoTempC,
      hourlyDecayRatePct: input.spoilage.hourlyDecayRatePct,
      doNothingLossIdr: input.spoilage.baselineLossIdr,
      candidateOptions: compactSummary,
    }),
    fallbackBuilder: buildDeterministicFallback,
    timeoutMs: 8500,
    testHooks: opts?.llmTestHooks,
  });

  // Hard deterministic guard: LLM cannot override a BLOCKER or invent unknown buyerIds
  const validSafeIds = new Set(nonBlockedOptions.map((o) => o.buyerId));
  let safeRecommendedBuyerId = llmRes.data.recommendedBuyerId;
  if (!validSafeIds.has(safeRecommendedBuyerId)) {
    safeRecommendedBuyerId = topSafeOption?.buyerId ?? "";
  }

  // Ensure every candidate option has a critique & deterministic blocker statuses are preserved
  const critiqueByBuyer = new Map(
    llmRes.data.optionCritiques.map((c) => [c.buyerId, c])
  );
  const mergedCritiques = input.options.map((opt) => {
    const existing = critiqueByBuyer.get(opt.buyerId);
    const enforcedStatus: "APPROVED_SAFE" | "WARNING_TRAP" | "REJECTED_BLOCKER" =
      opt.hasBlocker
        ? "REJECTED_BLOCKER"
        : opt.deterministicFlags.length > 0
          ? "WARNING_TRAP"
          : existing?.status === "REJECTED_BLOCKER"
            ? "WARNING_TRAP"
            : existing?.status ?? "APPROVED_SAFE";

    const mergedTags = Array.from(
      new Set([
        ...opt.deterministicFlags.map((f) => f.code),
        ...(existing?.riskTags ?? []),
      ])
    );

    const rawCritique = existing?.critiqueId?.trim() ?? "";
    const isValidProse = (text: string) =>
      text.length >= 20 && /\s/.test(text) && !/^[A-Z0-9_-]+$/.test(text);

    return {
      optionLabel: opt.optionLabel,
      buyerId: opt.buyerId,
      status: enforcedStatus,
      critiqueId: isValidProse(rawCritique)
        ? rawCritique
        : opt.deterministicFlags.length > 0
          ? opt.deterministicFlags.map((f) => f.summaryId).join(" ")
          : `Aman untuk bongkar segera pada ${opt.arrivalLabelWib}.`,
      riskTags: mergedTags.length > 0 ? mergedTags : ["VERIFIED_OK"],
    };
  });

  const finalVerdict =
    nonBlockedOptions.length === 0
      ? "NO_SAFE_OPTION"
      : anyHardFlag && llmRes.data.verdict === "PROCEED_WITH_RECOMMENDED"
        ? "CAUTION_REVIEW_FLAGS"
        : llmRes.data.verdict;

  const rawHeadline = llmRes.data.headlineChallengeId.trim();
  const safeHeadlineChallengeId =
    rawHeadline.length >= 20 &&
    /\s/.test(rawHeadline) &&
    !/^[A-Z0-9_-]+$/.test(rawHeadline)
      ? rawHeadline
      : buildDeterministicFallback().headlineChallengeId;

  return {
    ...llmRes.data,
    headlineChallengeId: safeHeadlineChallengeId,
    verdict: finalVerdict,
    recommendedBuyerId: safeRecommendedBuyerId,
    optionCritiques: mergedCritiques,
    deterministicTrapCaught: Boolean(anyHardFlag),
    llmSource: llmRes.source,
    modelName: llmRes.modelName,
    failoverTriggered: llmRes.failoverTriggered,
    failoverReason: llmRes.failoverReason,
    tokensIn: llmRes.tokensIn,
    tokensOut: llmRes.tokensOut,
    estimatedCostIdr: llmRes.estimatedCostIdr,
    latencyMs: Date.now() - start,
  };
}
