"use client";

import {
  Activity,
  Play,
  RefreshCw,
  SlidersHorizontal,
  Terminal,
  Truck,
} from "lucide-react";
import dynamic from "next/dynamic";
import { useCallback, useEffect, useMemo, useState } from "react";
import type { RunState } from "@/lib/db-types";
import {
  formatHourLabel,
  formatIdr,
  formatIdrCompact,
  formatWeightKg,
} from "@/lib/format";
import type {
  AgentStreamEvent,
  DispatchArtifacts,
  LiveAgentStepState,
  RunAuditResponse,
  RunProposal,
  RunTelemetry,
  SecondaryBuyerRecord,
  SessionBootstrapResponse,
  ShipmentRecord,
} from "@/types/cockpit";
import AgentStreamPanel from "./agent-stream-panel";
import AuditInspectorDrawer from "./audit-inspector-drawer";
import DecisionAndOutputs from "./decision-and-outputs";
import SpoilageChart from "./spoilage-chart";

const CorridorMap = dynamic(() => import("./corridor-map"), {
  ssr: false,
  loading: () => (
    <div className="flex h-[360px] w-full items-center justify-center rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-recessed)] text-xs font-medium text-[var(--ink-secondary)] lg:h-[430px]">
      Memuat peta koridor Jawa Barat → Jabodetabek...
    </div>
  ),
});

function createInitialAgentSteps(): LiveAgentStepState[] {
  return [
    {
      agentNumber: 1,
      agentName: "Weather & Route Sentinel",
      status: "idle",
      descriptionId: "Menarik cuaca Open-Meteo & rute OSRM pada titik gangguan.",
      tools: [],
    },
    {
      agentNumber: 2,
      agentName: "Spoilage & Margin Hedger",
      status: "idle",
      descriptionId: "Menghitung laju susut Q10 deterministik & kerugian/jam.",
      tools: [],
    },
    {
      agentNumber: 3,
      agentName: "Secondary Buyer Orchestrator",
      status: "idle",
      descriptionId: "Memindai pembeli sekunder PostgreSQL & rute paralel OSRM.",
      tools: [],
    },
    {
      agentNumber: 4,
      agentName: "Fair-Split & Dispatch Auditor",
      status: "idle",
      descriptionId: "Menghitung bagi hasil petani eksak Rp 1 & draf WA sopir.",
      tools: [],
    },
    {
      agentNumber: 5,
      agentName: "Adversarial Critic",
      status: "idle",
      descriptionId: "Menguji jebakan jam buka dermaga, kapasitas, dan margin.",
      tools: [],
    },
  ];
}

function AlihMuatBrandMark() {
  return (
    <svg
      width="26"
      height="26"
      viewBox="0 0 28 28"
      fill="none"
      aria-hidden="true"
      className="shrink-0"
    >
      <rect width="28" height="28" rx="7" fill="#0F6E4A" />
      <path
        d="M6 19.5H13.5C15.5 19.5 16.5 18 16.5 16V10.5"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinecap="round"
      />
      <path
        d="M13 12.5L16.5 9L20 12.5"
        stroke="#FFFFFF"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M16.5 19.5H21.5"
        stroke="#A7DFC5"
        strokeWidth="2.2"
        strokeLinecap="round"
        strokeDasharray="2 3"
      />
    </svg>
  );
}

function statusPillInfo(state: RunState | "IDLE"): {
  label: string;
  className: string;
} {
  switch (state) {
    case "ANALYZING":
      return {
        label: "Analisis 5 Agen",
        className:
          "border-[var(--status-info-border)] bg-[var(--status-info-tint)] text-[var(--status-info)]",
      };
    case "REPLANNING":
      return {
        label: "Partial Re-Plan (3–5)",
        className:
          "border-[var(--status-amber-border)] bg-[var(--status-amber-tint)] text-[var(--status-amber)]",
      };
    case "AWAITING_HUMAN_APPROVAL":
      return {
        label: "Menunggu Persetujuan HITL",
        className:
          "border-[var(--status-amber-border)] bg-[var(--status-amber-tint)] text-[var(--status-amber)]",
      };
    case "DISPATCHED":
      return {
        label: "Alih Muat Aktif",
        className:
          "border-[var(--brand-emerald-border)] bg-[var(--brand-emerald-tint)] text-[var(--brand-emerald)]",
      };
    default:
      return {
        label: "Siaga Koridor",
        className:
          "border-[var(--border-subtle)] bg-[var(--surface-recessed)] text-[var(--ink-secondary)]",
      };
  }
}

export default function AlihMuatCockpit() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [judgeBypass, setJudgeBypass] = useState(false);
  const [demoKey, setDemoKey] = useState<string | null>(null);
  const [shipments, setShipments] = useState<ShipmentRecord[]>([]);
  const [buyers, setBuyers] = useState<SecondaryBuyerRecord[]>([]);
  const [selectedShipmentId, setSelectedShipmentId] = useState<string | null>(
    null
  );

  // Disturbance sliders (50% scope cut: 3 curated scenarios + simple sliders)
  const [showSliders, setShowSliders] = useState(false);
  const [delayHours, setDelayHours] = useState<number>(7);
  const [tempOverrideC, setTempOverrideC] = useState<number>(31);
  const [hourWib, setHourWib] = useState<number>(3);

  // Live run state
  const [runId, setRunId] = useState<string | null>(null);
  const [runState, setRunState] = useState<RunState | "IDLE">("IDLE");
  const [runVersion, setRunVersion] = useState<number>(1);
  const [totalLatencyMs, setTotalLatencyMs] = useState<number | null>(null);
  const [steps, setSteps] = useState<LiveAgentStepState[]>(
    createInitialAgentSteps
  );
  const [telemetry, setTelemetry] = useState<RunTelemetry | null>(null);
  const [proposal, setProposal] = useState<RunProposal | null>(null);
  const [selectedBuyerId, setSelectedBuyerId] = useState<string | null>(null);
  const [dispatchArtifacts, setDispatchArtifacts] =
    useState<DispatchArtifacts | null>(null);
  const [auditData, setAuditData] = useState<RunAuditResponse | null>(null);

  // UI controls
  const [isLoadingSession, setIsLoadingSession] = useState(true);
  const [isStreaming, setIsStreaming] = useState(false);
  const [isSubmittingHitl, setIsSubmittingHitl] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [inspectorOpen, setInspectorOpen] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [mobileTab, setMobileTab] = useState<"map" | "agents" | "decision">(
    "map"
  );

  const activeShipment = useMemo(
    () => shipments.find((s) => s.id === selectedShipmentId) ?? shipments[0] ?? null,
    [shipments, selectedShipmentId]
  );

  const selectedOption = useMemo(() => {
    if (!proposal) return null;
    return (
      proposal.options.find((o) => o.buyerId === selectedBuyerId) ??
      proposal.options.find((o) => o.buyerId === proposal.recommendedBuyerId) ??
      proposal.options[0] ??
      null
    );
  }, [proposal, selectedBuyerId]);

  const syncSlidersFromShipment = useCallback((shipment: ShipmentRecord) => {
    setDelayHours(shipment.defaultDelayHours);
    setTempOverrideC(shipment.cargoTempC);
    setHourWib(shipment.defaultHourWib);
  }, []);

  const loadSession = useCallback(
    async (explicitDemoKey?: string | null) => {
      const keyToUse =
        explicitDemoKey !== undefined
          ? explicitDemoKey
          : typeof window !== "undefined"
            ? new URLSearchParams(window.location.search).get("demo_key")
            : null;
      const headers: HeadersInit = {};
      if (keyToUse) headers["x-demo-key"] = keyToUse;
      const url = keyToUse
        ? `/api/session?demo_key=${encodeURIComponent(keyToUse)}`
        : "/api/session";
      try {
        const res = await fetch(url, { headers });
        if (!res.ok) throw new Error("Gagal memuat sesi sandbox AlihMuat.");
        const data = (await res.json()) as SessionBootstrapResponse;
        setDemoKey(keyToUse ?? null);
        setSessionId(data.sessionId);
        setJudgeBypass(data.judgeBypass);
        setShipments(data.shipments);
        setBuyers(data.secondaryBuyers);
        if (data.shipments.length > 0) {
          const first = data.shipments[0];
          setSelectedShipmentId(first.id);
          syncSlidersFromShipment(first);
        }
      } catch (err) {
        setErrorBanner(
          err instanceof Error ? err.message : "Gagal terhubung ke server."
        );
      } finally {
        setIsLoadingSession(false);
      }
    },
    [syncSlidersFromShipment]
  );

  useEffect(() => {
    let active = true;
    const bootstrap = async () => {
      if (!active) return;
      await loadSession();
    };
    void bootstrap();
    return () => {
      active = false;
    };
  }, [loadSession]);

  const fetchAudit = useCallback(async (targetRunId: string) => {
    try {
      const res = await fetch(`/api/runs/${targetRunId}`);
      if (res.ok) {
        const json = (await res.json()) as RunAuditResponse;
        setAuditData(json);
      }
    } catch {
      // Non-fatal background audit refresh
    }
  }, []);

  const consumeAgentSseStream = useCallback(
    async (response: Response) => {
      if (!response.body) {
        throw new Error("Stream SSE tidak tersedia dari server.");
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let latestRunId: string | null = null;

      const handleEvent = (evt: AgentStreamEvent) => {
        switch (evt.type) {
          case "run_started":
            latestRunId = evt.runId;
            setRunId(evt.runId);
            setRunVersion(evt.version);
            setRunState(
              evt.mode === "partial_replan" ? "REPLANNING" : "ANALYZING"
            );
            break;

          case "agent_skipped":
            setSteps((prev) =>
              prev.map((s) =>
                s.agentNumber === evt.agentNumber
                  ? {
                      ...s,
                      status: "skipped",
                      headlineId: evt.reason,
                      reusedFromVersion: evt.reusedFromVersion,
                    }
                  : s
              )
            );
            break;

          case "agent_start":
            setSteps((prev) =>
              prev.map((s) =>
                s.agentNumber === evt.agentNumber
                  ? {
                      ...s,
                      status: "running",
                      descriptionId: evt.descriptionId,
                      headlineId: undefined,
                      tools: [],
                    }
                  : s
              )
            );
            break;

          case "tool_result":
            setSteps((prev) =>
              prev.map((s) =>
                s.agentNumber === evt.agentNumber
                  ? {
                      ...s,
                      tools: [
                        ...s.tools,
                        {
                          toolName: evt.toolName,
                          source: evt.source,
                          latencyMs: evt.latencyMs,
                          summaryId: evt.summaryId,
                        },
                      ],
                    }
                  : s
              )
            );
            break;

          case "agent_complete":
            setSteps((prev) =>
              prev.map((s) =>
                s.agentNumber === evt.agentNumber
                  ? {
                      ...s,
                      status: "done",
                      latencyMs: evt.latencyMs,
                      headlineId: evt.headlineId,
                    }
                  : s
              )
            );
            break;

          case "awaiting_approval":
            latestRunId = evt.runId;
            setRunId(evt.runId);
            setRunVersion(evt.version);
            setRunState(evt.state);
            setTotalLatencyMs(evt.totalLatencyMs);
            setTelemetry(evt.telemetry);
            setProposal(evt.proposal);
            setSelectedBuyerId(
              evt.proposal.recommendedBuyerId ||
                evt.proposal.options[0]?.buyerId ||
                null
            );
            setDispatchArtifacts(null);
            break;

          case "error":
            setErrorBanner(`${evt.code}: ${evt.message}`);
            break;
        }
      };

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split("\n\n");
        buffer = frames.pop() ?? "";

        for (const frame of frames) {
          const dataLine = frame
            .split("\n")
            .find((line) => line.startsWith("data:"));
          if (!dataLine) continue;
          const rawJson = dataLine.slice(5).trim();
          if (!rawJson) continue;
          try {
            const parsed = JSON.parse(rawJson) as AgentStreamEvent;
            handleEvent(parsed);
          } catch {
            // Skip malformed partial frame
          }
        }
      }

      if (latestRunId) {
        await fetchAudit(latestRunId);
      }
    },
    [fetchAudit]
  );

  const handleSelectScenario = (shipment: ShipmentRecord) => {
    if (isStreaming) return;
    setSelectedShipmentId(shipment.id);
    syncSlidersFromShipment(shipment);
    setRunId(null);
    setRunState("IDLE");
    setRunVersion(1);
    setTotalLatencyMs(null);
    setSteps(createInitialAgentSteps());
    setTelemetry(null);
    setProposal(null);
    setSelectedBuyerId(null);
    setDispatchArtifacts(null);
    setAuditData(null);
    setErrorBanner(null);
  };

  const handleStartCrisisRun = async () => {
    if (!activeShipment || isStreaming) return;
    setErrorBanner(null);
    setIsStreaming(true);
    setRunState("ANALYZING");
    setRunVersion(1);
    setTotalLatencyMs(null);
    setSteps(createInitialAgentSteps());
    setTelemetry(null);
    setProposal(null);
    setDispatchArtifacts(null);
    setAuditData(null);
    setMobileTab("agents");

    try {
      const headers: HeadersInit = {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      };
      if (demoKey) headers["x-demo-key"] = demoKey;

      const payload: Record<string, unknown> = {
        shipmentId: activeShipment.id,
        delayHours,
        currentHourWib: hourWib,
        stream: true,
      };
      if (activeShipment.cargoMode === "iot_coldbox") {
        payload.iotBoxTempOverrideC = tempOverrideC;
      } else {
        payload.ambientTempOverrideC = tempOverrideC;
      }

      const res = await fetch("/api/runs", {
        method: "POST",
        headers,
        body: JSON.stringify(payload),
      });

      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(
          errJson.message ?? `Server mengembalikan HTTP ${res.status}`
        );
      }

      await consumeAgentSseStream(res);
    } catch (err) {
      setRunState("IDLE");
      setErrorBanner(
        err instanceof Error ? err.message : "Gagal menjalankan analisis 5 agen."
      );
    } finally {
      setIsStreaming(false);
    }
  };

  const handlePartialReplan = async (params: {
    excludeBuyerIds: string[];
    maxExtraFuelIdr: number | null;
    requireImmediateUnload: boolean;
    managerName: string;
    reason: string;
  }) => {
    if (!runId || isStreaming) return;
    setErrorBanner(null);
    setIsStreaming(true);
    setRunState("REPLANNING");
    setTotalLatencyMs(null);
    setSteps((prev) =>
      prev.map((s) =>
        s.agentNumber >= 3
          ? {
              ...s,
              status: "idle",
              headlineId: undefined,
              latencyMs: undefined,
              tools: [],
            }
          : s
      )
    );

    try {
      const replanHeaders: HeadersInit = {
        "Content-Type": "application/json",
        Accept: "text/event-stream",
      };
      if (demoKey) replanHeaders["x-demo-key"] = demoKey;

      const res = await fetch(`/api/runs/${runId}/replan`, {
        method: "POST",
        headers: replanHeaders,
        body: JSON.stringify({
          idempotencyKey: `replan-${runId}-${Date.now()}`,
          managerName: params.managerName,
          reason: params.reason,
          excludeBuyerIds: params.excludeBuyerIds,
          maxExtraFuelIdr: params.maxExtraFuelIdr,
          requireImmediateUnload: params.requireImmediateUnload,
          stream: true,
        }),
      });

      if (!res.ok) {
        const errJson = (await res.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(
          errJson.message ?? `Gagal Partial Re-Plan (HTTP ${res.status})`
        );
      }

      await consumeAgentSseStream(res);
    } catch (err) {
      setRunState("AWAITING_HUMAN_APPROVAL");
      setErrorBanner(
        err instanceof Error ? err.message : "Gagal menjalankan Partial Re-Plan."
      );
    } finally {
      setIsStreaming(false);
    }
  };

  const handleApproveDispatch = async (params: {
    selectedBuyerId: string;
    managerName: string;
    note: string;
  }) => {
    if (!runId || isSubmittingHitl) return;
    setIsSubmittingHitl(true);
    setErrorBanner(null);

    try {
      const res = await fetch(`/api/runs/${runId}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "APPROVE",
          approvalConfirmed: true,
          idempotencyKey: `approve-${runId}-v${runVersion}-${params.selectedBuyerId}`,
          selectedBuyerId: params.selectedBuyerId,
          managerName: params.managerName,
          note: params.note,
        }),
      });

      const json = (await res.json().catch(() => ({}))) as {
        state?: RunState;
        artifacts?: DispatchArtifacts;
        error?: string;
        message?: string;
      };

      if (!res.ok) {
        throw new Error(
          `${json.error ?? `HTTP ${res.status}`}: ${
            json.message ?? "Persetujuan ditolak backend."
          }`
        );
      }

      setRunState("DISPATCHED");
      setDispatchArtifacts(json.artifacts ?? null);
      setShipments((prev) =>
        prev.map((s) =>
          s.id === activeShipment?.id ? { ...s, status: "REROUTED" } : s
        )
      );
      await fetchAudit(runId);
    } catch (err) {
      setErrorBanner(
        err instanceof Error ? err.message : "Gagal menyetujui dispatch."
      );
    } finally {
      setIsSubmittingHitl(false);
    }
  };

  const handleResetSandbox = async () => {
    if (isResetting || isStreaming) return;
    setIsResetting(true);
    try {
      await fetch("/api/session/reset", { method: "POST" });
      setRunId(null);
      setRunState("IDLE");
      setRunVersion(1);
      setTotalLatencyMs(null);
      setSteps(createInitialAgentSteps());
      setTelemetry(null);
      setProposal(null);
      setSelectedBuyerId(null);
      setDispatchArtifacts(null);
      setAuditData(null);
      setErrorBanner(null);
      await loadSession();
    } finally {
      setIsResetting(false);
    }
  };

  const statusPill = statusPillInfo(runState);

  return (
    <div className="min-h-screen bg-[var(--surface-ground)] pb-10">
      {/* Top Operational Command Header */}
      <header className="no-print sticky top-0 z-30 border-b border-[var(--border-subtle)] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-3 px-4">
          <div className="flex min-w-0 items-center gap-2.5">
            <AlihMuatBrandMark />
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h1 className="text-sm font-extrabold tracking-[-0.02em] text-[var(--ink-primary)] sm:text-base">
                  AlihMuat
                </h1>
                <span
                  className={`hidden rounded-md border px-2 py-0.5 text-[11px] font-semibold sm:inline-flex ${statusPill.className}`}
                >
                  {statusPill.label}
                </span>
                {judgeBypass && (
                  <span className="hidden rounded border border-[var(--status-info-border)] bg-[var(--status-info-tint)] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[var(--status-info)] md:inline-flex">
                    Judge Key Aktif
                  </span>
                )}
              </div>
              <p className="hidden truncate text-[11px] text-[var(--ink-secondary)] md:block">
                Kendali Alih Muatan Pangan Segar · Koridor Jawa Barat → Jabodetabek
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={() => {
                if (runId) void fetchAudit(runId);
                setInspectorOpen(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-recessed)]"
            >
              <Terminal className="h-3.5 w-3.5 text-[var(--brand-emerald)]" />
              <span className="hidden sm:inline">Audit &amp; Tool Logs</span>
              <span className="sm:hidden">Audit</span>
            </button>
            <button
              type="button"
              disabled={isResetting || isStreaming}
              onClick={() => void handleResetSandbox()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-ground)] px-2.5 py-1.5 text-xs font-medium text-[var(--ink-secondary)] transition-colors hover:bg-[var(--surface-recessed)] hover:text-[var(--ink-primary)] disabled:opacity-45"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isResetting ? "animate-spin" : ""}`}
              />
              <span className="hidden sm:inline">Reset Sandbox</span>
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-[1440px] space-y-4 px-4 pt-4">
        {/* Scenario Selection & Instant Trigger Bar (Visible Immediately Above the Fold) */}
        <section
          aria-label="Pemilih Skenario Krisis Koridor"
          className="no-print rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-3.5"
        >
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="grid flex-1 grid-cols-1 gap-2 sm:grid-cols-3">
              {isLoadingSession
                ? [1, 2, 3].map((i) => (
                    <div
                      key={i}
                      className="h-[74px] animate-pulse rounded-lg bg-[var(--surface-recessed)]"
                    />
                  ))
                : shipments.map((shipment) => {
                    const isActive = shipment.id === activeShipment?.id;
                    return (
                      <button
                        key={shipment.id}
                        type="button"
                        disabled={isStreaming}
                        onClick={() => handleSelectScenario(shipment)}
                        className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                          isActive
                            ? "border-[var(--brand-emerald)] bg-[var(--brand-emerald-tint)]/70"
                            : "border-[var(--border-subtle)] bg-[var(--surface-ground)] hover:border-[var(--border-strong)] hover:bg-white"
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 font-mono text-[11px] font-semibold text-[var(--ink-secondary)]">
                            <Truck className="h-3 w-3" strokeWidth={1.75} />
                            {shipment.code}
                          </span>
                          <span className="font-mono text-[11px] font-bold text-[var(--ink-primary)] tabular-nums">
                            {formatIdrCompact(shipment.baselineValueIdr)}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-xs font-bold text-[var(--ink-primary)]">
                          {shipment.title}
                        </p>
                        <p className="mt-0.5 truncate text-[11px] text-[var(--ink-secondary)]">
                          {formatWeightKg(shipment.tonnageKg)} ·{" "}
                          {shipment.farmerCount} petani/nelayan
                        </p>
                      </button>
                    );
                  })}
            </div>

            <div className="flex shrink-0 flex-col gap-2 sm:flex-row lg:flex-col xl:flex-row">
              <button
                type="button"
                onClick={() => setShowSliders((prev) => !prev)}
                className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-recessed)]"
              >
                <SlidersHorizontal className="h-3.5 w-3.5" />
                Parameter Krisis
              </button>
              <button
                type="button"
                disabled={!activeShipment || isStreaming || isLoadingSession}
                onClick={() => void handleStartCrisisRun()}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-[var(--brand-emerald)] px-4 py-2.5 text-xs font-bold text-white transition-colors hover:bg-[var(--brand-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-50"
              >
                {isStreaming ? (
                  <>
                    <Activity className="h-4 w-4 animate-pulse" />
                    Menjalankan 5 Agen...
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5 fill-current" />
                    Jalankan Analisis 5 Agen
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Active Scenario Brief + Collapsible Disturbance Parameter Sliders */}
          {activeShipment && (
            <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-2.5 text-xs text-[var(--ink-secondary)]">
              <p className="max-w-3xl leading-snug">
                <strong className="text-[var(--ink-primary)]">
                  {activeShipment.originName} → {activeShipment.destName}:
                </strong>{" "}
                {activeShipment.description}
              </p>
              <div className="flex items-center gap-3 font-mono text-[11px] text-[var(--ink-primary)] tabular-nums">
                <span>Tunda: {delayHours}j</span>
                <span>
                  {activeShipment.cargoMode === "iot_coldbox"
                    ? `IoT Box: ${tempOverrideC}°C`
                    : `Suhu Luar: ${tempOverrideC}°C`}
                </span>
                <span>Pukul: {formatHourLabel(hourWib)}</span>
              </div>
            </div>
          )}

          {showSliders && activeShipment && (
            <div className="mt-3 grid grid-cols-1 gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-ground)] p-3 sm:grid-cols-3">
              <label className="block text-xs">
                <span className="flex justify-between font-medium text-[var(--ink-primary)]">
                  <span>Durasi Hambatan (Jam)</span>
                  <span className="font-mono font-bold tabular-nums">
                    {delayHours} jam
                  </span>
                </span>
                <input
                  type="range"
                  min={1}
                  max={14}
                  step={0.5}
                  value={delayHours}
                  onChange={(e) => setDelayHours(Number(e.target.value))}
                  className="mt-1.5 w-full accent-[var(--brand-emerald)]"
                />
              </label>

              <label className="block text-xs">
                <span className="flex justify-between font-medium text-[var(--ink-primary)]">
                  <span>
                    {activeShipment.cargoMode === "iot_coldbox"
                      ? "Suhu Sensor Cold-Box (°C)"
                      : "Suhu Udara Koridor (°C)"}
                  </span>
                  <span className="font-mono font-bold tabular-nums">
                    {tempOverrideC}°C
                  </span>
                </span>
                <input
                  type="range"
                  min={activeShipment.cargoMode === "iot_coldbox" ? 6 : 22}
                  max={38}
                  step={0.5}
                  value={tempOverrideC}
                  onChange={(e) => setTempOverrideC(Number(e.target.value))}
                  className="mt-1.5 w-full accent-[var(--status-danger)]"
                />
              </label>

              <label className="block text-xs">
                <span className="flex justify-between font-medium text-[var(--ink-primary)]">
                  <span>Jam Kejadian (WIB)</span>
                  <span className="font-mono font-bold tabular-nums">
                    {formatHourLabel(hourWib)}
                  </span>
                </span>
                <input
                  type="range"
                  min={0}
                  max={23}
                  step={0.5}
                  value={hourWib}
                  onChange={(e) => setHourWib(Number(e.target.value))}
                  className="mt-1.5 w-full accent-[var(--status-info)]"
                />
              </label>
            </div>
          )}
        </section>

        {/* Mobile Responsive Segmented View Switcher (<1024px, optimized for 390px QR voters) */}
        <nav
          aria-label="Navigasi Panel Mobile"
          className="no-print sticky top-14 z-20 grid grid-cols-3 gap-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-recessed)] p-1 lg:hidden"
        >
          <button
            type="button"
            onClick={() => setMobileTab("map")}
            className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
              mobileTab === "map"
                ? "bg-white text-[var(--ink-primary)] shadow-xs"
                : "text-[var(--ink-secondary)]"
            }`}
          >
            Peta &amp; Q10
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("agents")}
            className={`rounded-lg py-2 text-xs font-semibold transition-colors ${
              mobileTab === "agents"
                ? "bg-white text-[var(--ink-primary)] shadow-xs"
                : "text-[var(--ink-secondary)]"
            }`}
          >
            Sidang 5 Agen
          </button>
          <button
            type="button"
            onClick={() => setMobileTab("decision")}
            className={`relative rounded-lg py-2 text-xs font-semibold transition-colors ${
              mobileTab === "decision"
                ? "bg-white text-[var(--ink-primary)] shadow-xs"
                : "text-[var(--ink-secondary)]"
            }`}
          >
            Keputusan
            {runState === "AWAITING_HUMAN_APPROVAL" && (
              <span className="ml-1 inline-block h-2 w-2 rounded-full bg-[var(--status-amber)]" />
            )}
            {runState === "DISPATCHED" && (
              <span className="ml-1 inline-block h-2 w-2 rounded-full bg-[var(--brand-emerald)]" />
            )}
          </button>
        </nav>

        {/* Main Dual-Pane Operational Cockpit */}
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* LEFT PANE: Corridor Map + Q10 Thermal Spoilage Chart */}
          <div
            className={`no-print space-y-4 lg:col-span-7 ${
              mobileTab === "map" ? "block" : "hidden lg:block"
            }`}
          >
            <CorridorMap
              shipment={activeShipment}
              allBuyers={buyers}
              telemetry={telemetry}
              proposal={proposal}
              runState={runState}
              selectedBuyerId={selectedBuyerId}
              onSelectBuyer={(buyerId) => setSelectedBuyerId(buyerId)}
            />

            <SpoilageChart
              spoilage={telemetry?.spoilage ?? null}
              selectedOption={selectedOption}
            />

            {telemetry && selectedOption && proposal && activeShipment && (
              <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                  <div>
                    <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
                      Ringkasan Penyelamatan Muatan &amp; Checklist Lapangan
                    </h2>
                    <p className="text-xs text-[var(--ink-secondary)]">
                      Armada {activeShipment.vehiclePlate} (Pak{" "}
                      {activeShipment.driverName}) → {selectedOption.buyerName}
                    </p>
                  </div>
                  <span className="font-mono text-xs font-semibold text-[var(--brand-emerald)] tabular-nums">
                    {selectedOption.sellableWeightKg.toLocaleString("id-ID")} kg
                    terselamatkan
                  </span>
                </div>

                <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                  <div className="rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-tint)] p-3">
                    <span className="block text-[11px] font-medium text-[var(--status-danger)]">
                      Skenario Tunggu (Do Nothing)
                    </span>
                    <span className="mt-1 block font-mono text-sm font-bold text-[var(--ink-primary)] tabular-nums">
                      {formatIdr(telemetry.spoilage.baselineDoNothingValueIdr)}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[var(--status-danger)]">
                      Susut {telemetry.spoilage.projectedSpoilagePct}% (rugi{" "}
                      {formatIdrCompact(telemetry.spoilage.baselineLossIdr)})
                    </span>
                  </div>

                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-ground)] p-3">
                    <span className="block text-[11px] font-medium text-[var(--ink-secondary)]">
                      Hasil Bersih Opsi {selectedOption.optionLabel}
                    </span>
                    <span className="mt-1 block font-mono text-sm font-bold text-[var(--ink-primary)] tabular-nums">
                      {formatIdr(selectedOption.netRecoveryIdr)}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[var(--ink-secondary)]">
                      Susut {selectedOption.spoilageAtUnloadPct}% · Logistik{" "}
                      {formatIdrCompact(selectedOption.rerouteLogisticsCostIdr)}
                    </span>
                  </div>

                  <div className="rounded-lg border border-[var(--brand-emerald-border)] bg-[var(--brand-emerald-tint)] p-3">
                    <span className="block text-[11px] font-medium text-[var(--brand-emerald)]">
                      Nilai Diselamatkan ({activeShipment.farmerCount} Petani)
                    </span>
                    <span className="mt-1 block font-mono text-sm font-bold text-[var(--brand-emerald)] tabular-nums">
                      +{formatIdr(selectedOption.deltaVsDoNothingIdr)}
                    </span>
                    <span className="mt-0.5 block text-[11px] text-[var(--brand-emerald)]">
                      0 aplikasi baru sopir &amp; petani
                    </span>
                  </div>
                </div>

                {proposal.critic.operatorChecklistId.length > 0 && (
                  <div className="mt-3 border-t border-[var(--border-subtle)] pt-3">
                    <p className="text-[11px] font-semibold text-[var(--ink-secondary)]">
                      Checklist Verifikasi Manajer Sebelum Dispatch:
                    </p>
                    <ul className="mt-1.5 space-y-1 text-xs text-[var(--ink-primary)]">
                      {proposal.critic.operatorChecklistId.map((item, idx) => (
                        <li key={idx} className="flex items-start gap-2">
                          <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--brand-emerald)]" />
                          <span className="leading-snug">{item}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RIGHT PANE: Glass-Box 5-Agent Stream + HITL Decision & Outputs */}
          <div className="space-y-4 lg:col-span-5">
            <div
              className={`no-print ${
                mobileTab === "agents" ? "block" : "hidden lg:block"
              }`}
            >
              <AgentStreamPanel
                steps={steps}
                runVersion={runVersion}
                totalLatencyMs={totalLatencyMs}
                isStreaming={isStreaming}
                proposal={proposal}
              />
            </div>

            <div
              className={
                mobileTab === "decision" ? "block" : "hidden lg:block"
              }
            >
              <DecisionAndOutputs
                shipment={activeShipment}
                runState={runState}
                proposal={proposal}
                selectedBuyerId={selectedBuyerId}
                onSelectBuyer={(buyerId) => setSelectedBuyerId(buyerId)}
                onApproveDispatch={handleApproveDispatch}
                onPartialReplan={handlePartialReplan}
                onRestartFullAnalysis={() => void handleStartCrisisRun()}
                isSubmittingHitl={isSubmittingHitl}
                isStreaming={isStreaming}
                dispatchArtifacts={dispatchArtifacts}
                errorBanner={errorBanner}
              />
            </div>
          </div>
        </div>
      </main>

      <AuditInspectorDrawer
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
        audit={auditData}
        runId={runId}
        sessionId={sessionId}
      />
    </div>
  );
}
