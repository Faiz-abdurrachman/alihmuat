import crypto from "node:crypto";
import { and, asc, eq } from "drizzle-orm";
import { z } from "zod";
import type { AppDb } from "@/db";
import {
  agentTraces,
  crisisRuns,
  hitlApprovals,
  shipments,
  type RunConstraints,
  type RunState,
  type TriggerType,
} from "@/db/schema";
import type { FarmerSplitSummary } from "@/lib/domain/economics";
import { formatHourWib } from "@/lib/domain/geo";
import { COMMODITY_PROFILES, type SpoilageResult } from "@/lib/domain/spoilage";
import {
  buildDispatchArtifacts,
  type DispatchArtifacts,
} from "./dispatch-artifacts";
import { runStructuredLlm } from "./llm";
import {
  calculateFarmerSplitsTool,
  calculateQ10SpoilageTool,
  computeOsrmRouteTool,
  fetchLiveWeatherTool,
  querySecondaryBuyersTool,
  runAdversarialCriticTool,
  type AdversarialCriticOutput,
  type LiveWeatherOutput,
  type OsrmRouteOutput,
  type RankedBuyerOption,
  type ToolRuntimeOptions,
} from "./tools";

export class HttpDomainError extends Error {
  public readonly status: number;
  public readonly code: string;
  public readonly details?: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const SentinelBriefSchema = z.object({
  severityHeadlineId: z.string(),
  routeImpactSummaryId: z.string(),
  urgencyActionId: z.string(),
});

const DispatchNoteSchema = z.object({
  driverInstructionId: z.string(),
  buyerNegotiationOpeningId: z.string(),
  farmerCommunicationNoteId: z.string(),
});

export interface RunTelemetry {
  weather: LiveWeatherOutput;
  originToTriggerRoute: OsrmRouteOutput;
  triggerToOriginalDestRoute: OsrmRouteOutput;
  spoilage: SpoilageResult;
  sentinelBrief: z.infer<typeof SentinelBriefSchema>;
  ambientTempUsedC: number;
  iotBoxTempUsedC: number | null;
}

export interface RunProposal {
  version: number;
  options: RankedBuyerOption[];
  farmerSplitsByBuyerId: Record<string, FarmerSplitSummary>;
  dispatchNotes: z.infer<typeof DispatchNoteSchema>;
  critic: AdversarialCriticOutput;
  recommendedBuyerId: string;
  totalEligibleBuyers: number;
  excludedBuyersCount: number;
}

export type AgentStreamEvent =
  | {
      type: "run_started";
      runId: string;
      shipmentId: string;
      version: number;
      mode: "full" | "partial_replan";
      timestampIso: string;
    }
  | {
      type: "agent_skipped";
      agentNumber: 1 | 2;
      agentName: string;
      reason: string;
      reusedFromVersion: number;
    }
  | {
      type: "agent_start";
      agentNumber: 1 | 2 | 3 | 4 | 5;
      agentName: string;
      descriptionId: string;
    }
  | {
      type: "tool_result";
      agentNumber: 1 | 2 | 3 | 4 | 5;
      agentName: string;
      toolName: string;
      source: string;
      latencyMs: number;
      summaryId: string;
      metrics?: Record<string, unknown>;
    }
  | {
      type: "agent_complete";
      agentNumber: 1 | 2 | 3 | 4 | 5;
      agentName: string;
      latencyMs: number;
      headlineId: string;
      payload: Record<string, unknown>;
    }
  | {
      type: "awaiting_approval";
      runId: string;
      version: number;
      state: "AWAITING_HUMAN_APPROVAL";
      totalLatencyMs: number;
      telemetry: RunTelemetry;
      proposal: RunProposal;
    }
  | {
      type: "error";
      code: string;
      message: string;
    };

export type StreamEmitter = (event: AgentStreamEvent) => void;

export interface StartCrisisRunInput {
  sessionId: string;
  shipmentId: string;
  triggerType?: TriggerType;
  triggerLat?: number;
  triggerLng?: number;
  triggerLabel?: string;
  delayHours?: number;
  currentHourWib?: number;
  ambientTempOverrideC?: number;
  iotBoxTempOverrideC?: number;
  constraints?: Partial<RunConstraints>;
}

export interface FullCrisisRunResult {
  runId: string;
  version: number;
  state: RunState;
  totalLatencyMs: number;
  telemetry: RunTelemetry;
  proposal: RunProposal;
}

async function persistTrace(
  db: AppDb,
  params: {
    runId: string;
    runVersion: number;
    stepOrder: number;
    agentName: string;
    toolName: string;
    source: string;
    inputJson: Record<string, unknown>;
    outputJson: Record<string, unknown>;
    latencyMs: number;
    tokensIn?: number;
    tokensOut?: number;
    estimatedCostIdr?: number;
  }
): Promise<void> {
  await db.insert(agentTraces).values({
    id: crypto.randomUUID(),
    runId: params.runId,
    runVersion: params.runVersion,
    stepOrder: params.stepOrder,
    agentName: params.agentName,
    toolName: params.toolName,
    source: params.source,
    inputJson: params.inputJson,
    outputJson: params.outputJson,
    latencyMs: params.latencyMs,
    tokensIn: params.tokensIn ?? 0,
    tokensOut: params.tokensOut ?? 0,
    estimatedCostIdr: params.estimatedCostIdr ?? 0,
  });
}

async function runAgents3To5(params: {
  db: AppDb;
  runId: string;
  runVersion: number;
  shipment: typeof shipments.$inferSelect;
  triggerLat: number;
  triggerLng: number;
  currentHourWib: number;
  telemetry: RunTelemetry;
  constraints: RunConstraints;
  emit?: StreamEmitter;
  toolOpts?: ToolRuntimeOptions;
  startingStepOrder: number;
}): Promise<RunProposal> {
  const {
    db,
    runId,
    runVersion,
    shipment,
    triggerLat,
    triggerLng,
    currentHourWib,
    telemetry,
    constraints,
    emit,
    toolOpts,
  } = params;
  let stepOrder = params.startingStepOrder;
  const profile = COMMODITY_PROFILES[shipment.commodity];

  // =========================================================================
  // AGENT 3 — Secondary Buyer Orchestrator (Postgres SQL + Parallel OSRM)
  // =========================================================================
  const a3Start = Date.now();
  emit?.({
    type: "agent_start",
    agentNumber: 3,
    agentName: "Secondary Buyer Orchestrator",
    descriptionId:
      "Mencari pembeli sekunder di PostgreSQL, menghitung rute jalan paralel OSRM, dan menyaring margin bersih.",
  });

  const buyerQueryInput = {
    lat: triggerLat,
    lng: triggerLng,
    commodity: shipment.commodity,
    tonnageKg: shipment.tonnageKg,
    effectiveCargoTempC: telemetry.spoilage.effectiveCargoTempC,
    priorSpoilagePct: telemetry.spoilage.priorSpoilagePct,
    baselineDoNothingValueIdr: telemetry.spoilage.baselineDoNothingValueIdr,
    currentHourWib,
    excludeBuyerIds: constraints.excludeBuyerIds,
    maxExtraFuelIdr: constraints.maxExtraFuelIdr ?? null,
    requireImmediateUnload: constraints.requireImmediateUnload ?? false,
  };

  const buyerResult = await querySecondaryBuyersTool(db, buyerQueryInput, toolOpts);

  await persistTrace(db, {
    runId,
    runVersion,
    stepOrder: stepOrder++,
    agentName: "Secondary Buyer Orchestrator",
    toolName: "query_secondary_buyers",
    source: buyerResult.source,
    inputJson: buyerQueryInput as unknown as Record<string, unknown>,
    outputJson: {
      totalEligibleInDb: buyerResult.totalEligibleInDb,
      excludedCount: buyerResult.excludedCount,
      osrmLiveCount: buyerResult.osrmLiveCount,
      osrmFallbackCount: buyerResult.osrmFallbackCount,
      options: buyerResult.options.map((o) => ({
        optionLabel: o.optionLabel,
        buyerId: o.buyerId,
        buyerName: o.buyerName,
        routeDistanceKm: o.routeDistanceKm,
        dockWaitHours: o.dockWaitHours,
        netRecoveryIdr: o.netRecoveryIdr,
        deltaVsDoNothingIdr: o.deltaVsDoNothingIdr,
        flags: o.deterministicFlags.map((f) => f.code),
      })),
    },
    latencyMs: buyerResult.latencyMs,
  });

  const topBuyer = buyerResult.options[0];
  emit?.({
    type: "tool_result",
    agentNumber: 3,
    agentName: "Secondary Buyer Orchestrator",
    toolName: "query_secondary_buyers",
    source: buyerResult.source,
    latencyMs: buyerResult.latencyMs,
    summaryId: topBuyer
      ? `Menemukan ${buyerResult.totalEligibleInDb} pembeli koridor (${buyerResult.excludedCount} dikecualikan); Opsi A ${topBuyer.buyerName} (+Rp ${topBuyer.deltaVsDoNothingIdr.toLocaleString("id-ID")} vs tunggu).`
      : "Tidak ada pembeli koridor tersisa yang memenuhi kendala.",
    metrics: {
      optionsCount: buyerResult.options.length,
      osrmLiveCount: buyerResult.osrmLiveCount,
      osrmFallbackCount: buyerResult.osrmFallbackCount,
    },
  });

  emit?.({
    type: "agent_complete",
    agentNumber: 3,
    agentName: "Secondary Buyer Orchestrator",
    latencyMs: Date.now() - a3Start,
    headlineId: topBuyer
      ? `Top 3 kandidat siap diaudit: ${buyerResult.options
          .map((o) => `[${o.optionLabel}] ${o.buyerName}`)
          .join(" · ")}`
      : "Tidak ada kandidat pembeli sekunder aktif.",
    payload: {
      optionsCount: buyerResult.options.length,
    },
  });

  // =========================================================================
  // AGENT 4 — Fair-Split & Dispatch Auditor (Exact-Integer Rp + LLM phrasing)
  // =========================================================================
  const a4Start = Date.now();
  emit?.({
    type: "agent_start",
    agentNumber: 4,
    agentName: "Fair-Split & Dispatch Auditor",
    descriptionId:
      "Menghitung pembagian hasil petani eksak hingga Rp 1 dan menyusun instruksi alih muat untuk sopir & PIC.",
  });

  const farmerSplitsByBuyerId: Record<string, FarmerSplitSummary> = {};
  let totalSplitLatencyMs = 0;

  for (const option of buyerResult.options) {
    const splitRes = await calculateFarmerSplitsTool(db, {
      shipmentId: shipment.id,
      netRecoveryIdr: option.netRecoveryIdr,
      baselineDoNothingIdr: telemetry.spoilage.baselineDoNothingValueIdr,
    });
    farmerSplitsByBuyerId[option.buyerId] = splitRes.split;
    totalSplitLatencyMs += splitRes.latencyMs;
  }

  const primarySplit = topBuyer
    ? farmerSplitsByBuyerId[topBuyer.buyerId]
    : undefined;

  await persistTrace(db, {
    runId,
    runVersion,
    stepOrder: stepOrder++,
    agentName: "Fair-Split & Dispatch Auditor",
    toolName: "calculate_farmer_splits",
    source: "postgres_sql",
    inputJson: {
      shipmentId: shipment.id,
      evaluatedOptionIds: buyerResult.options.map((o) => o.buyerId),
    },
    outputJson: {
      farmerCount: primarySplit?.lines.length ?? 0,
      totalWeightKg: primarySplit?.totalWeightKg ?? 0,
      topOptionNetRecoveryIdr: primarySplit?.totalNetRecoveryIdr ?? 0,
      topOptionSavedIdr: primarySplit?.totalSavedIdr ?? 0,
      exactSumVerified:
        primarySplit !== undefined
          ? primarySplit.lines.reduce((s, l) => s + l.payoutIdr, 0) ===
            primarySplit.totalNetRecoveryIdr
          : true,
    },
    latencyMs: totalSplitLatencyMs,
  });

  emit?.({
    type: "tool_result",
    agentNumber: 4,
    agentName: "Fair-Split & Dispatch Auditor",
    toolName: "calculate_farmer_splits",
    source: "postgres_sql",
    latencyMs: totalSplitLatencyMs,
    summaryId: primarySplit
      ? `Pembagian ${primarySplit.lines.length} lot petani terverifikasi eksak Rp ${primarySplit.totalNetRecoveryIdr.toLocaleString("id-ID")} (menyelamatkan Rp ${primarySplit.totalSavedIdr.toLocaleString("id-ID")}).`
      : "Tidak ada lot petani untuk dibagi.",
  });

  const dispatchLlm = await runStructuredLlm({
    schema: DispatchNoteSchema,
    system:
      "Anda adalah asisten operasional koperasi pangan Indonesia pada sistem AlihMuat. Tulis instruksi super ringkas, praktis, dan sopan dalam Bahasa Indonesia (maksimal 2 kalimat per field). JANGAN ubah angka Rupiah atau jarak.",
    prompt: JSON.stringify({
      driverName: shipment.driverName,
      vehiclePlate: shipment.vehiclePlate,
      commodity: profile.name,
      tonnageKg: shipment.tonnageKg,
      topBuyerName: topBuyer?.buyerName ?? "Belum ada",
      topBuyerEtaWib: topBuyer?.arrivalLabelWib ?? "-",
      farmerCount: primarySplit?.lines.length ?? 0,
      savedIdr: primarySplit?.totalSavedIdr ?? 0,
      operatorNote: constraints.operatorNote ?? "",
    }),
    fallbackBuilder: () => ({
      driverInstructionId: topBuyer
        ? `Pak ${shipment.driverName}, alihkan armada ${shipment.vehiclePlate} menuju ${topBuyer.buyerName} (estimasi tiba ${topBuyer.arrivalLabelWib}). Hubungi PIC ${topBuyer.contactName} 15 menit sebelum tiba di gerbang.`
        : `Pak ${shipment.driverName}, tahan posisi aman sambil menunggu instruksi lanjutan manajer operasional.`,
      buyerNegotiationOpeningId: topBuyer
        ? `Selamat pagi ${topBuyer.contactName}, kami koperasi asal ${shipment.originName} membawa ${shipment.tonnageKg.toLocaleString("id-ID")} kg ${profile.name} siap bongkar darurat pukul ${topBuyer.arrivalLabelWib} dengan harga referensi Rp ${topBuyer.effectivePricePerKgIdr.toLocaleString("id-ID")}/kg.`
        : "Menunggu konfirmasi pembeli alternatif.",
      farmerCommunicationNoteId: primarySplit
        ? `Pengalihan muatan menyelamatkan sekitar Rp ${primarySplit.totalSavedIdr.toLocaleString("id-ID")} untuk ${primarySplit.lines.length} petani/nelayan dibandingkan menunggu kemacetan; slip bagi hasil proporsional terlampir.`
        : "Menunggu persetujuan manajer operasional.",
    }),
    timeoutMs: 6500,
    testHooks: toolOpts?.llmTestHooks,
  });

  await persistTrace(db, {
    runId,
    runVersion,
    stepOrder: stepOrder++,
    agentName: "Fair-Split & Dispatch Auditor",
    toolName: "draft_dispatch_communications",
    source: dispatchLlm.source,
    inputJson: {
      topBuyerId: topBuyer?.buyerId ?? null,
      model: dispatchLlm.modelName,
    },
    outputJson: {
      ...dispatchLlm.data,
      failoverTriggered: dispatchLlm.failoverTriggered,
      failoverReason: dispatchLlm.failoverReason ?? null,
    },
    latencyMs: dispatchLlm.latencyMs,
    tokensIn: dispatchLlm.tokensIn,
    tokensOut: dispatchLlm.tokensOut,
    estimatedCostIdr: dispatchLlm.estimatedCostIdr,
  });

  emit?.({
    type: "agent_complete",
    agentNumber: 4,
    agentName: "Fair-Split & Dispatch Auditor",
    latencyMs: Date.now() - a4Start,
    headlineId: primarySplit
      ? `Slip bagi hasil ${primarySplit.lines.length} petani & draf WA sopir siap diverifikasi Kritikus.`
      : "Draf komunikasi darurat selesai.",
    payload: {
      farmerCount: primarySplit?.lines.length ?? 0,
      modelSource: dispatchLlm.source,
    },
  });

  // =========================================================================
  // AGENT 5 — Adversarial Critic (Hard Rules + LLM Stress-Test)
  // =========================================================================
  const a5Start = Date.now();
  emit?.({
    type: "agent_start",
    agentNumber: 5,
    agentName: "Adversarial Critic",
    descriptionId:
      "Menguji silang jam buka dermaga, risiko susut antre, kapasitas, dan jebakan margin sebelum kunci HITL.",
  });

  const criticResult = await runAdversarialCriticTool(
    {
      commodityName: profile.name,
      tonnageKg: shipment.tonnageKg,
      currentHourWib,
      spoilage: telemetry.spoilage,
      options: buyerResult.options,
    },
    toolOpts
  );

  await persistTrace(db, {
    runId,
    runVersion,
    stepOrder: stepOrder++,
    agentName: "Adversarial Critic",
    toolName: "run_adversarial_critic",
    source: criticResult.llmSource,
    inputJson: {
      optionIds: buyerResult.options.map((o) => o.buyerId),
      currentHourWib: formatHourWib(currentHourWib),
      deterministicFlagsFound: buyerResult.options.flatMap((o) =>
        o.deterministicFlags.map((f) => ({ buyerId: o.buyerId, code: f.code }))
      ),
    },
    outputJson: {
      verdict: criticResult.verdict,
      confidenceScore: criticResult.confidenceScore,
      recommendedBuyerId: criticResult.recommendedBuyerId,
      deterministicTrapCaught: criticResult.deterministicTrapCaught,
      headlineChallengeId: criticResult.headlineChallengeId,
      failoverTriggered: criticResult.failoverTriggered,
      failoverReason: criticResult.failoverReason ?? null,
    },
    latencyMs: criticResult.latencyMs,
    tokensIn: criticResult.tokensIn,
    tokensOut: criticResult.tokensOut,
    estimatedCostIdr: criticResult.estimatedCostIdr,
  });

  const trapCount = buyerResult.options.reduce(
    (sum, opt) => sum + opt.deterministicFlags.length,
    0
  );

  emit?.({
    type: "tool_result",
    agentNumber: 5,
    agentName: "Adversarial Critic",
    toolName: "run_adversarial_critic",
    source: criticResult.llmSource,
    latencyMs: criticResult.latencyMs,
    summaryId:
      trapCount > 0
        ? `Uji aturan keras selesai: ${trapCount} jebakan operasional terdeteksi pada kandidat pembeli (keyakinan ${criticResult.confidenceScore}%).`
        : `Seluruh ${buyerResult.options.length} kandidat lolos uji jam buka dermaga, kapasitas, dan margin (keyakinan ${criticResult.confidenceScore}%).`,
    metrics: {
      verdict: criticResult.verdict,
      confidenceScore: criticResult.confidenceScore,
      deterministicTrapCaught: criticResult.deterministicTrapCaught,
    },
  });

  emit?.({
    type: "agent_complete",
    agentNumber: 5,
    agentName: "Adversarial Critic",
    latencyMs: Date.now() - a5Start,
    headlineId:
      trapCount > 0
        ? `Terdeteksi ${trapCount} peringatan operasional — lihat putusan Kritikus di bawah.`
        : `Audit silang selesai — rekomendasi aman dikunci ke gerbang HITL.`,
    payload: {
      verdict: criticResult.verdict,
      recommendedBuyerId: criticResult.recommendedBuyerId,
      confidenceScore: criticResult.confidenceScore,
    },
  });

  return {
    version: runVersion,
    options: buyerResult.options,
    farmerSplitsByBuyerId,
    dispatchNotes: dispatchLlm.data,
    critic: criticResult,
    recommendedBuyerId: criticResult.recommendedBuyerId,
    totalEligibleBuyers: buyerResult.totalEligibleInDb,
    excludedBuyersCount: buyerResult.excludedCount,
  };
}

export async function executeFullCrisisRun(
  db: AppDb,
  input: StartCrisisRunInput,
  emit?: StreamEmitter,
  toolOpts?: ToolRuntimeOptions
): Promise<FullCrisisRunResult> {
  const runStart = Date.now();

  const [shipment] = await db
    .select()
    .from(shipments)
    .where(
      and(
        eq(shipments.id, input.shipmentId),
        eq(shipments.sessionId, input.sessionId)
      )
    );

  if (!shipment) {
    throw new HttpDomainError(
      404,
      "SHIPMENT_NOT_FOUND",
      "Pengiriman tidak ditemukan di sesi sandbox ini."
    );
  }

  const runId = crypto.randomUUID();
  const triggerType = input.triggerType ?? shipment.defaultTriggerType;
  const triggerLat = input.triggerLat ?? shipment.defaultTriggerLat;
  const triggerLng = input.triggerLng ?? shipment.defaultTriggerLng;
  const triggerLabel = input.triggerLabel ?? shipment.defaultTriggerLabel;
  const delayHours = input.delayHours ?? shipment.defaultDelayHours;
  const currentHourWib = input.currentHourWib ?? shipment.defaultHourWib;
  const constraints: RunConstraints = {
    excludeBuyerIds: input.constraints?.excludeBuyerIds ?? [],
    maxExtraFuelIdr: input.constraints?.maxExtraFuelIdr ?? null,
    requireImmediateUnload: input.constraints?.requireImmediateUnload ?? false,
    operatorNote: input.constraints?.operatorNote ?? "",
  };

  await db.insert(crisisRuns).values({
    id: runId,
    sessionId: input.sessionId,
    shipmentId: shipment.id,
    triggerType,
    triggerLat,
    triggerLng,
    triggerLabel,
    delayHours,
    currentHourWib,
    constraintsJson: constraints,
    telemetryJson: null,
    proposalJson: null,
    state: "ANALYZING",
    selectedOptionId: null,
    version: 1,
  });

  await db
    .update(shipments)
    .set({ status: "DISRUPTED" })
    .where(eq(shipments.id, shipment.id));

  emit?.({
    type: "run_started",
    runId,
    shipmentId: shipment.id,
    version: 1,
    mode: "full",
    timestampIso: new Date().toISOString(),
  });

  let stepOrder = 1;
  const profile = COMMODITY_PROFILES[shipment.commodity];

  // =========================================================================
  // AGENT 1 — Weather & Route Sentinel (Parallel Open-Meteo + OSRM + LLM #1)
  // =========================================================================
  const a1Start = Date.now();
  emit?.({
    type: "agent_start",
    agentNumber: 1,
    agentName: "Weather & Route Sentinel",
    descriptionId:
      "Menarik cuaca real-time Open-Meteo dan profil rute jalan OSRM pada titik gangguan.",
  });

  const [weather, originToTriggerRoute, triggerToOriginalDestRoute] =
    await Promise.all([
      fetchLiveWeatherTool(
        {
          lat: triggerLat,
          lng: triggerLng,
          fallbackTempC:
            shipment.cargoMode === "ambient" ? shipment.cargoTempC : 29.5,
        },
        toolOpts
      ),
      computeOsrmRouteTool(
        {
          fromLat: shipment.originLat,
          fromLng: shipment.originLng,
          toLat: triggerLat,
          toLng: triggerLng,
        },
        toolOpts
      ),
      computeOsrmRouteTool(
        {
          fromLat: triggerLat,
          fromLng: triggerLng,
          toLat: shipment.destLat,
          toLng: shipment.destLng,
        },
        toolOpts
      ),
    ]);

  await persistTrace(db, {
    runId,
    runVersion: 1,
    stepOrder: stepOrder++,
    agentName: "Weather & Route Sentinel",
    toolName: "fetch_live_weather",
    source: weather.source,
    inputJson: { lat: triggerLat, lng: triggerLng },
    outputJson: weather as unknown as Record<string, unknown>,
    latencyMs: weather.latencyMs,
  });

  emit?.({
    type: "tool_result",
    agentNumber: 1,
    agentName: "Weather & Route Sentinel",
    toolName: "fetch_live_weather",
    source: weather.source,
    latencyMs: weather.latencyMs,
    summaryId: `Cuaca titik krisis: ${weather.temperatureC}°C, kelembapan ${weather.relativeHumidityPct}%, ${weather.weatherLabelId}.`,
    metrics: {
      temperatureC: weather.temperatureC,
      precipitationMm: weather.precipitationMm,
    },
  });

  await persistTrace(db, {
    runId,
    runVersion: 1,
    stepOrder: stepOrder++,
    agentName: "Weather & Route Sentinel",
    toolName: "compute_osrm_route",
    source: triggerToOriginalDestRoute.source,
    inputJson: {
      fromLat: triggerLat,
      fromLng: triggerLng,
      toLat: shipment.destLat,
      toLng: shipment.destLng,
    },
    outputJson: {
      remainingDistanceKm: triggerToOriginalDestRoute.distanceKm,
      remainingNormalHours: triggerToOriginalDestRoute.durationHours,
      source: triggerToOriginalDestRoute.source,
    },
    latencyMs: triggerToOriginalDestRoute.latencyMs,
  });

  emit?.({
    type: "tool_result",
    agentNumber: 1,
    agentName: "Weather & Route Sentinel",
    toolName: "compute_osrm_route",
    source: triggerToOriginalDestRoute.source,
    latencyMs: triggerToOriginalDestRoute.latencyMs,
    summaryId: `Sisa jalur normal ke ${shipment.destName}: ${triggerToOriginalDestRoute.distanceKm} km (${triggerToOriginalDestRoute.durationHours} jam) + tunda ${delayHours} jam.`,
  });

  const ambientTempUsedC =
    typeof input.ambientTempOverrideC === "number"
      ? input.ambientTempOverrideC
      : shipment.cargoMode === "ambient"
        ? Math.max(weather.temperatureC, shipment.cargoTempC)
        : weather.temperatureC;

  const iotBoxTempUsedC =
    shipment.cargoMode === "iot_coldbox"
      ? (input.iotBoxTempOverrideC ?? shipment.cargoTempC)
      : null;

  const sentinelLlm = await runStructuredLlm({
    schema: SentinelBriefSchema,
    system:
      "Anda adalah Weather & Route Sentinel pada sistem logistik pangan segar AlihMuat Indonesia. Buat ringkasan krisis sangat singkat (maksimal 1–2 kalimat per field) dalam Bahasa Indonesia profesional.",
    prompt: JSON.stringify({
      triggerLabel,
      triggerType,
      commodity: profile.name,
      tonnageKg: shipment.tonnageKg,
      weatherTempC: weather.temperatureC,
      weatherLabel: weather.weatherLabelId,
      delayHours,
      cargoMode: shipment.cargoMode,
      iotBoxTempC: iotBoxTempUsedC,
      originalDest: shipment.destName,
    }),
    fallbackBuilder: () => ({
      severityHeadlineId: `Krisis ${profile.name} (${shipment.tonnageKg.toLocaleString("id-ID")} kg): ${triggerLabel}.`,
      routeImpactSummaryId: `Truk tertahan di koridor dengan estimasi tunda ${delayHours} jam menuju ${shipment.destName}; kondisi cuaca ${weather.temperatureC}°C (${weather.weatherLabelId}).`,
      urgencyActionId:
        shipment.cargoMode === "iot_coldbox"
          ? `Suhu box pendingin melonjak ke ${iotBoxTempUsedC}°C — segera hitung laju pembusukan Q10 dan cari cold hub terdekat.`
          : `Panas terpal di atas ${ambientTempUsedC}°C mempercepat respirasi muatan — segera evaluasi pengalihan ke pembeli koridor.`,
    }),
    timeoutMs: 6500,
    testHooks: toolOpts?.llmTestHooks,
  });

  await persistTrace(db, {
    runId,
    runVersion: 1,
    stepOrder: stepOrder++,
    agentName: "Weather & Route Sentinel",
    toolName: "synthesize_crisis_brief",
    source: sentinelLlm.source,
    inputJson: { triggerType, delayHours, model: sentinelLlm.modelName },
    outputJson: {
      ...sentinelLlm.data,
      failoverTriggered: sentinelLlm.failoverTriggered,
      failoverReason: sentinelLlm.failoverReason ?? null,
    },
    latencyMs: sentinelLlm.latencyMs,
    tokensIn: sentinelLlm.tokensIn,
    tokensOut: sentinelLlm.tokensOut,
    estimatedCostIdr: sentinelLlm.estimatedCostIdr,
  });

  emit?.({
    type: "agent_complete",
    agentNumber: 1,
    agentName: "Weather & Route Sentinel",
    latencyMs: Date.now() - a1Start,
    headlineId: sentinelLlm.data.severityHeadlineId,
    payload: {
      weather,
      sentinelBrief: sentinelLlm.data,
    },
  });

  // =========================================================================
  // AGENT 2 — Spoilage & Margin Hedger (100% Deterministic Q10 Math)
  // =========================================================================
  const a2Start = Date.now();
  emit?.({
    type: "agent_start",
    agentNumber: 2,
    agentName: "Spoilage & Margin Hedger",
    descriptionId:
      "Menjalankan model kinetika termal Q10 deterministik untuk kurva susut pangan & kerugian per jam.",
  });

  const spoilageInput = {
    commodity: shipment.commodity,
    cargoMode: shipment.cargoMode,
    ambientTempC: ambientTempUsedC,
    iotBoxTempC: iotBoxTempUsedC,
    priorSpoilagePct: shipment.defaultPriorSpoilagePct,
    originalRemainingEtaHours: triggerToOriginalDestRoute.durationHours,
    delayHours,
    tonnageKg: shipment.tonnageKg,
    baselineValueIdr: shipment.baselineValueIdr,
    doNothingRejectionPenaltyPct:
      triggerType === "qc_rejection" ? shipment.defaultQcPenaltyPct : 0,
  };

  const spoilageRes = calculateQ10SpoilageTool(spoilageInput);

  await persistTrace(db, {
    runId,
    runVersion: 1,
    stepOrder: stepOrder++,
    agentName: "Spoilage & Margin Hedger",
    toolName: "calculate_q10_spoilage",
    source: spoilageRes.source,
    inputJson: spoilageInput as unknown as Record<string, unknown>,
    outputJson: {
      effectiveCargoTempC: spoilageRes.result.effectiveCargoTempC,
      q10Factor: spoilageRes.result.q10Factor,
      hourlyDecayRatePct: spoilageRes.result.hourlyDecayRatePct,
      projectedSpoilagePct: spoilageRes.result.projectedSpoilagePct,
      baselineDoNothingValueIdr: spoilageRes.result.baselineDoNothingValueIdr,
      baselineLossIdr: spoilageRes.result.baselineLossIdr,
      lossPerHourIdr: spoilageRes.result.lossPerHourIdr,
      riskSeverity: spoilageRes.result.riskSeverity,
    },
    latencyMs: spoilageRes.latencyMs,
  });

  emit?.({
    type: "tool_result",
    agentNumber: 2,
    agentName: "Spoilage & Margin Hedger",
    toolName: "calculate_q10_spoilage",
    source: spoilageRes.source,
    latencyMs: spoilageRes.latencyMs,
    summaryId: `Suhu efektif kargo ${spoilageRes.result.effectiveCargoTempC}°C → laju susut ${spoilageRes.result.hourlyDecayRatePct}%/jam (Rp ${spoilageRes.result.lossPerHourIdr.toLocaleString("id-ID")}/jam). Jika dibiarkan: susut ${spoilageRes.result.projectedSpoilagePct}% (rugi Rp ${spoilageRes.result.baselineLossIdr.toLocaleString("id-ID")}).`,
    metrics: {
      effectiveCargoTempC: spoilageRes.result.effectiveCargoTempC,
      hourlyDecayRatePct: spoilageRes.result.hourlyDecayRatePct,
      projectedSpoilagePct: spoilageRes.result.projectedSpoilagePct,
      baselineLossIdr: spoilageRes.result.baselineLossIdr,
    },
  });

  emit?.({
    type: "agent_complete",
    agentNumber: 2,
    agentName: "Spoilage & Margin Hedger",
    latencyMs: Date.now() - a2Start,
    headlineId: `Status ${spoilageRes.result.riskSeverity}: Potensi rugi Rp ${spoilageRes.result.baselineLossIdr.toLocaleString("id-ID")} jika menunggu.`,
    payload: {
      spoilage: spoilageRes.result,
    },
  });

  const telemetry: RunTelemetry = {
    weather,
    originToTriggerRoute,
    triggerToOriginalDestRoute,
    spoilage: spoilageRes.result,
    sentinelBrief: sentinelLlm.data,
    ambientTempUsedC,
    iotBoxTempUsedC,
  };

  // Persist locked Agents 1–2 telemetry before running Agents 3–5
  await db
    .update(crisisRuns)
    .set({
      telemetryJson: telemetry as unknown as Record<string, unknown>,
      updatedAt: new Date(),
    })
    .where(eq(crisisRuns.id, runId));

  // Execute Agents 3 → 4 → 5
  const proposal = await runAgents3To5({
    db,
    runId,
    runVersion: 1,
    shipment,
    triggerLat,
    triggerLng,
    currentHourWib,
    telemetry,
    constraints,
    emit,
    toolOpts,
    startingStepOrder: stepOrder,
  });

  await db
    .update(crisisRuns)
    .set({
      proposalJson: proposal as unknown as Record<string, unknown>,
      selectedOptionId: proposal.recommendedBuyerId || null,
      state: "AWAITING_HUMAN_APPROVAL",
      updatedAt: new Date(),
    })
    .where(eq(crisisRuns.id, runId));

  const totalLatencyMs = Date.now() - runStart;

  emit?.({
    type: "awaiting_approval",
    runId,
    version: 1,
    state: "AWAITING_HUMAN_APPROVAL",
    totalLatencyMs,
    telemetry,
    proposal,
  });

  return {
    runId,
    version: 1,
    state: "AWAITING_HUMAN_APPROVAL",
    totalLatencyMs,
    telemetry,
    proposal,
  };
}

export interface PartialReplanInput {
  sessionId: string;
  runId: string;
  idempotencyKey: string;
  managerName: string;
  reason: string;
  excludeBuyerIds?: string[];
  maxExtraFuelIdr?: number | null;
  requireImmediateUnload?: boolean;
}

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function assertValidRunId(runId: string): void {
  if (!UUID_PATTERN.test(runId)) {
    throw new HttpDomainError(
      400,
      "INVALID_RUN_ID",
      "Format runId tidak valid (wajib UUID)."
    );
  }
}

export async function executePartialReplan(
  db: AppDb,
  input: PartialReplanInput,
  emit?: StreamEmitter,
  toolOpts?: ToolRuntimeOptions
): Promise<FullCrisisRunResult> {
  assertValidRunId(input.runId);
  const start = Date.now();

  const [run] = await db
    .select()
    .from(crisisRuns)
    .where(
      and(eq(crisisRuns.id, input.runId), eq(crisisRuns.sessionId, input.sessionId))
    );

  if (!run) {
    throw new HttpDomainError(404, "RUN_NOT_FOUND", "Crisis run tidak ditemukan.");
  }

  if (run.state !== "AWAITING_HUMAN_APPROVAL") {
    throw new HttpDomainError(
      409,
      "INVALID_STATE",
      `Partial Re-Plan hanya diizinkan saat state AWAITING_HUMAN_APPROVAL (state saat ini: ${run.state}).`
    );
  }

  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, run.shipmentId));

  if (!shipment || !run.telemetryJson) {
    throw new HttpDomainError(
      409,
      "MISSING_TELEMETRY",
      "Telemetri Agen 1–2 belum tersedia untuk Partial Re-Plan."
    );
  }

  const telemetry = run.telemetryJson as unknown as RunTelemetry;

  // Record REJECT_REPLAN in hitl_approvals
  await db
    .insert(hitlApprovals)
    .values({
      id: crypto.randomUUID(),
      runId: run.id,
      runVersion: run.version,
      idempotencyKey: input.idempotencyKey,
      decision: "REJECT_REPLAN",
      selectedBuyerId: null,
      managerName: input.managerName.trim() || "Manajer Operasional",
      reasonOrConstraints: input.reason.trim() || "Revisi kendala operator",
    })
    .onConflictDoNothing({ target: hitlApprovals.idempotencyKey });

  const mergedExclude = Array.from(
    new Set([
      ...(run.constraintsJson.excludeBuyerIds ?? []),
      ...(input.excludeBuyerIds ?? []),
    ])
  );

  const nextConstraints: RunConstraints = {
    excludeBuyerIds: mergedExclude,
    maxExtraFuelIdr:
      input.maxExtraFuelIdr !== undefined
        ? input.maxExtraFuelIdr
        : run.constraintsJson.maxExtraFuelIdr ?? null,
    requireImmediateUnload:
      input.requireImmediateUnload !== undefined
        ? input.requireImmediateUnload
        : run.constraintsJson.requireImmediateUnload ?? false,
    operatorNote: input.reason.trim(),
  };

  const nextVersion = run.version + 1;

  await db
    .update(crisisRuns)
    .set({
      state: "REPLANNING",
      version: nextVersion,
      constraintsJson: nextConstraints,
      updatedAt: new Date(),
    })
    .where(eq(crisisRuns.id, run.id));

  emit?.({
    type: "run_started",
    runId: run.id,
    shipmentId: shipment.id,
    version: nextVersion,
    mode: "partial_replan",
    timestampIso: new Date().toISOString(),
  });

  // Explicitly skip Agents 1 & 2 and reuse locked telemetry
  emit?.({
    type: "agent_skipped",
    agentNumber: 1,
    agentName: "Weather & Route Sentinel",
    reason: "Telemetri cuaca & rute koridor v1 dipakai ulang tanpa panggilan ulang.",
    reusedFromVersion: 1,
  });
  emit?.({
    type: "agent_skipped",
    agentNumber: 2,
    agentName: "Spoilage & Margin Hedger",
    reason: "Kurva susut Q10 v1 tetap terkunci — langsung ke pencarian pembeli ulang.",
    reusedFromVersion: 1,
  });

  // Run ONLY Agents 3 → 4 → 5
  const proposal = await runAgents3To5({
    db,
    runId: run.id,
    runVersion: nextVersion,
    shipment,
    triggerLat: run.triggerLat,
    triggerLng: run.triggerLng,
    currentHourWib: run.currentHourWib,
    telemetry,
    constraints: nextConstraints,
    emit,
    toolOpts,
    startingStepOrder: 1,
  });

  await db
    .update(crisisRuns)
    .set({
      proposalJson: proposal as unknown as Record<string, unknown>,
      selectedOptionId: proposal.recommendedBuyerId || null,
      state: "AWAITING_HUMAN_APPROVAL",
      updatedAt: new Date(),
    })
    .where(eq(crisisRuns.id, run.id));

  const totalLatencyMs = Date.now() - start;

  emit?.({
    type: "awaiting_approval",
    runId: run.id,
    version: nextVersion,
    state: "AWAITING_HUMAN_APPROVAL",
    totalLatencyMs,
    telemetry,
    proposal,
  });

  return {
    runId: run.id,
    version: nextVersion,
    state: "AWAITING_HUMAN_APPROVAL",
    totalLatencyMs,
    telemetry,
    proposal,
  };
}

export interface HitlDispatchInput {
  sessionId: string;
  runId: string;
  decision?: string;
  approvalConfirmed?: boolean;
  idempotencyKey?: string;
  selectedBuyerId?: string;
  managerName?: string;
  note?: string;
}

export interface HitlDispatchResult {
  runId: string;
  state: "DISPATCHED";
  approvalId: string;
  idempotencyKey: string;
  idempotentReplay: boolean;
  approvedAtIso: string;
  selectedOption: RankedBuyerOption;
  artifacts: DispatchArtifacts;
}

export async function executeHitlDispatch(
  db: AppDb,
  input: HitlDispatchInput
): Promise<HitlDispatchResult> {
  assertValidRunId(input.runId);
  const [run] = await db
    .select()
    .from(crisisRuns)
    .where(
      and(eq(crisisRuns.id, input.runId), eq(crisisRuns.sessionId, input.sessionId))
    );

  if (!run) {
    throw new HttpDomainError(404, "RUN_NOT_FOUND", "Crisis run tidak ditemukan.");
  }

  // 1. Check idempotent replay first if idempotencyKey was provided
  if (input.idempotencyKey?.trim()) {
    const [existingApproval] = await db
      .select()
      .from(hitlApprovals)
      .where(
        and(
          eq(hitlApprovals.runId, run.id),
          eq(hitlApprovals.idempotencyKey, input.idempotencyKey.trim()),
          eq(hitlApprovals.decision, "APPROVE")
        )
      );

    if (existingApproval && run.proposalJson) {
      const [shipment] = await db
        .select()
        .from(shipments)
        .where(eq(shipments.id, run.shipmentId));
      const proposal = run.proposalJson as unknown as RunProposal;
      const selectedOption = proposal.options.find(
        (o) => o.buyerId === existingApproval.selectedBuyerId
      );
      if (shipment && selectedOption) {
        const farmerSplit = proposal.farmerSplitsByBuyerId[selectedOption.buyerId];
        const artifacts = buildDispatchArtifacts({
          shipmentCode: shipment.code,
          commodityName: COMMODITY_PROFILES[shipment.commodity].name,
          tonnageKg: shipment.tonnageKg,
          driverName: shipment.driverName,
          driverPhone: shipment.driverPhone,
          vehiclePlate: shipment.vehiclePlate,
          originName: shipment.originName,
          originalDestName: shipment.destName,
          triggerLabel: run.triggerLabel,
          selectedOption,
          farmerSplit,
          approvalId: existingApproval.id,
          managerName: existingApproval.managerName,
          approvedAtIso: existingApproval.approvedAt.toISOString(),
          runVersion: existingApproval.runVersion,
          driverDispatchNote: proposal.dispatchNotes.driverInstructionId,
        });

        return {
          runId: run.id,
          state: "DISPATCHED",
          approvalId: existingApproval.id,
          idempotencyKey: existingApproval.idempotencyKey,
          idempotentReplay: true,
          approvedAtIso: existingApproval.approvedAt.toISOString(),
          selectedOption,
          artifacts,
        };
      }
    }
  }

  // 2. Hard Server-Enforced HITL Gate (HTTP 403 APPROVAL_REQUIRED)
  if (
    input.decision !== "APPROVE" ||
    input.approvalConfirmed !== true ||
    !input.idempotencyKey?.trim() ||
    !input.managerName?.trim()
  ) {
    throw new HttpDomainError(
      403,
      "APPROVAL_REQUIRED",
      "Backend menolak dispatch tanpa tanda tangan persetujuan manusia (decision='APPROVE', approvalConfirmed=true, managerName, dan idempotencyKey wajib diisi)."
    );
  }

  // 3. Hard State Machine Guard (HTTP 409 INVALID_STATE)
  if (run.state !== "AWAITING_HUMAN_APPROVAL") {
    throw new HttpDomainError(
      409,
      "INVALID_STATE",
      `Dispatch hanya bisa dieksekusi pada state AWAITING_HUMAN_APPROVAL (state saat ini: ${run.state}).`
    );
  }

  if (!run.proposalJson) {
    throw new HttpDomainError(
      409,
      "MISSING_PROPOSAL",
      "Proposal opsi pengalihan belum terbentuk."
    );
  }

  const proposal = run.proposalJson as unknown as RunProposal;
  const targetBuyerId = input.selectedBuyerId?.trim() || proposal.recommendedBuyerId;
  const selectedOption = proposal.options.find((o) => o.buyerId === targetBuyerId);

  if (!selectedOption) {
    throw new HttpDomainError(
      400,
      "INVALID_BUYER_OPTION",
      `Pembeli '${targetBuyerId}' tidak termasuk dalam opsi proposal versi ${run.version}.`
    );
  }

  if (selectedOption.hasBlocker) {
    throw new HttpDomainError(
      422,
      "BLOCKER_DETECTED",
      `Opsi ${selectedOption.buyerName} memiliki pelanggaran keras (kapasitas/margin negatif) dan diblokir oleh backend.`
    );
  }

  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, run.shipmentId));

  if (!shipment) {
    throw new HttpDomainError(404, "SHIPMENT_NOT_FOUND", "Pengiriman tidak ditemukan.");
  }

  const approvalId = crypto.randomUUID();
  const approvedAt = new Date();
  const cleanManager = input.managerName.trim();
  const cleanIdempotencyKey = input.idempotencyKey.trim();

  await db.insert(hitlApprovals).values({
    id: approvalId,
    runId: run.id,
    runVersion: run.version,
    idempotencyKey: cleanIdempotencyKey,
    decision: "APPROVE",
    selectedBuyerId: selectedOption.buyerId,
    managerName: cleanManager,
    reasonOrConstraints:
      input.note?.trim() || `Disetujui menuju ${selectedOption.buyerName}`,
    approvedAt,
  });

  await db
    .update(crisisRuns)
    .set({
      state: "DISPATCHED",
      selectedOptionId: selectedOption.buyerId,
      updatedAt: approvedAt,
    })
    .where(eq(crisisRuns.id, run.id));

  await db
    .update(shipments)
    .set({ status: "REROUTED" })
    .where(eq(shipments.id, shipment.id));

  const farmerSplit = proposal.farmerSplitsByBuyerId[selectedOption.buyerId];
  const artifacts = buildDispatchArtifacts({
    shipmentCode: shipment.code,
    commodityName: COMMODITY_PROFILES[shipment.commodity].name,
    tonnageKg: shipment.tonnageKg,
    driverName: shipment.driverName,
    driverPhone: shipment.driverPhone,
    vehiclePlate: shipment.vehiclePlate,
    originName: shipment.originName,
    originalDestName: shipment.destName,
    triggerLabel: run.triggerLabel,
    selectedOption,
    farmerSplit,
    approvalId,
    managerName: cleanManager,
    approvedAtIso: approvedAt.toISOString(),
    runVersion: run.version,
    driverDispatchNote: proposal.dispatchNotes.driverInstructionId,
  });

  return {
    runId: run.id,
    state: "DISPATCHED",
    approvalId,
    idempotencyKey: cleanIdempotencyKey,
    idempotentReplay: false,
    approvedAtIso: approvedAt.toISOString(),
    selectedOption,
    artifacts,
  };
}

export async function getRunWithAuditTrail(
  db: AppDb,
  sessionId: string,
  runId: string
) {
  if (!UUID_PATTERN.test(runId)) {
    return null;
  }
  const [run] = await db
    .select()
    .from(crisisRuns)
    .where(and(eq(crisisRuns.id, runId), eq(crisisRuns.sessionId, sessionId)));

  if (!run) {
    return null;
  }

  const [shipment] = await db
    .select()
    .from(shipments)
    .where(eq(shipments.id, run.shipmentId));

  const traces = await db
    .select()
    .from(agentTraces)
    .where(eq(agentTraces.runId, run.id))
    .orderBy(asc(agentTraces.runVersion), asc(agentTraces.stepOrder));

  const approvals = await db
    .select()
    .from(hitlApprovals)
    .where(eq(hitlApprovals.runId, run.id))
    .orderBy(asc(hitlApprovals.approvedAt));

  let dispatchArtifacts: DispatchArtifacts | null = null;
  const approvedRecord = approvals.find((a) => a.decision === "APPROVE");

  if (
    run.state === "DISPATCHED" &&
    approvedRecord &&
    shipment &&
    run.proposalJson
  ) {
    const proposal = run.proposalJson as unknown as RunProposal;
    const selectedOption = proposal.options.find(
      (o) => o.buyerId === approvedRecord.selectedBuyerId
    );
    if (selectedOption) {
      const farmerSplit = proposal.farmerSplitsByBuyerId[selectedOption.buyerId];
      dispatchArtifacts = buildDispatchArtifacts({
        shipmentCode: shipment.code,
        commodityName: COMMODITY_PROFILES[shipment.commodity].name,
        tonnageKg: shipment.tonnageKg,
        driverName: shipment.driverName,
        driverPhone: shipment.driverPhone,
        vehiclePlate: shipment.vehiclePlate,
        originName: shipment.originName,
        originalDestName: shipment.destName,
        triggerLabel: run.triggerLabel,
        selectedOption,
        farmerSplit,
        approvalId: approvedRecord.id,
        managerName: approvedRecord.managerName,
        approvedAtIso: approvedRecord.approvedAt.toISOString(),
        runVersion: approvedRecord.runVersion,
        driverDispatchNote: proposal.dispatchNotes.driverInstructionId,
      });
    }
  }

  return {
    run,
    shipment,
    traces,
    approvals,
    dispatchArtifacts,
  };
}
