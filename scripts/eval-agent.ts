import { z } from "zod";
import { closeDbForTests, ensureDbReady } from "../src/db";
import { provisionSandboxSession } from "../src/db/seed";
import { SEED_SCENARIOS, SEED_SECONDARY_BUYERS } from "../src/db/seed-data";
import { runStructuredLlm } from "../src/lib/agent/llm";
import {
  executeFullCrisisRun,
  executeHitlDispatch,
  executePartialReplan,
  getRunWithAuditTrail,
  HttpDomainError,
  type AgentStreamEvent,
} from "../src/lib/agent/orchestrator";
import {
  computeOsrmRouteTool,
  fetchLiveWeatherTool,
} from "../src/lib/agent/tools";
import {
  calculateFarmerSplits,
  evaluateBuyerOption,
} from "../src/lib/domain/economics";

interface EvalCaseResult {
  id: string;
  name: string;
  passed: boolean;
  latencyMs: number;
  detail: string;
}

const OFFLINE_DETERMINISTIC_OPTS = {
  forceWeatherFallback: true,
  forceOsrmFallback: true,
  llmTestHooks: { forceOfflineFallback: true },
};

async function runCase(
  id: string,
  name: string,
  fn: () => Promise<string>
): Promise<EvalCaseResult> {
  const start = Date.now();
  try {
    const detail = await fn();
    return { id, name, passed: true, latencyMs: Date.now() - start, detail };
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    return { id, name, passed: false, latencyMs: Date.now() - start, detail };
  }
}

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function main() {
  process.env.ALIHMUAT_PGLITE_MEMORY = "1";
  const { db } = await ensureDbReady();
  const { sessionId } = await provisionSandboxSession(db);

  const results: EvalCaseResult[] = [];
  let scenario1RunId = "";
  let scenario1TopBuyerId = "";
  let scenario1ReplanRecBuyerId = "";
  let scenario1ApprovalId = "";
  const scenario1ApproveKey = `eval-approve-${sessionId}`;

  // EVAL-01: Scenario 1 (Pantura Cabai Rawit 3 ton, 18 farmers)
  results.push(
    await runCase(
      "EVAL-01",
      "Scenario 1: Banjir Pantura Cabai Rawit (3t, 18 petani) <= 12s",
      async () => {
        const res = await executeFullCrisisRun(
          db,
          { sessionId, shipmentId: `${sessionId}:pantura_cabai` },
          undefined,
          OFFLINE_DETERMINISTIC_OPTS
        );
        scenario1RunId = res.runId;
        scenario1TopBuyerId = res.proposal.options[0]?.buyerId ?? "";
        const topOpt = res.proposal.options[0];
        assert(res.state === "AWAITING_HUMAN_APPROVAL", `Expected AWAITING_HUMAN_APPROVAL, got ${res.state}`);
        assert(res.totalLatencyMs <= 12_000, `Exceeded 12s budget: ${res.totalLatencyMs}ms`);
        assert(topOpt && topOpt.deltaVsDoNothingIdr > 20_000_000, "Expected >Rp 20M rescued");
        return `Saved +Rp ${topOpt.deltaVsDoNothingIdr.toLocaleString("id-ID")} via ${topOpt.buyerName}`;
      }
    )
  );

  // EVAL-02: Scenario 2 (Bekasi Tomat 30% Cosmetic QC Return, 03:00 WIB)
  results.push(
    await runCase(
      "EVAL-02",
      "Scenario 2: Retur QC 30% Tomat Lembang (2t, 9 petani) <= 12s",
      async () => {
        const res = await executeFullCrisisRun(
          db,
          { sessionId, shipmentId: `${sessionId}:bekasi_tomat_qc` },
          undefined,
          OFFLINE_DETERMINISTIC_OPTS
        );
        const rec = res.proposal.options.find(
          (o) => o.buyerId === res.proposal.recommendedBuyerId
        );
        assert(res.state === "AWAITING_HUMAN_APPROVAL", "Must lock at HITL");
        assert(res.totalLatencyMs <= 12_000, `Exceeded 12s budget: ${res.totalLatencyMs}ms`);
        assert(rec && rec.deltaVsDoNothingIdr > 8_000_000, "Expected >Rp 8M rescued vs QC return");
        return `Saved +Rp ${rec.deltaVsDoNothingIdr.toLocaleString("id-ID")} via ${rec.buyerName}`;
      }
    )
  );

  // EVAL-03: Scenario 3 (Tol Cipali IoT Cold-Box 18C Ikan Tongkol, 12 fishermen)
  results.push(
    await runCase(
      "EVAL-03",
      "Scenario 3: IoT Cold-Box 18C Ikan Tongkol (1.5t, 12 nelayan)",
      async () => {
        const res = await executeFullCrisisRun(
          db,
          { sessionId, shipmentId: `${sessionId}:cipali_tongkol_iot` },
          undefined,
          OFFLINE_DETERMINISTIC_OPTS
        );
        const rec = res.proposal.options.find(
          (o) => o.buyerId === res.proposal.recommendedBuyerId
        );
        assert(res.telemetry.spoilage.effectiveCargoTempC === 18, "Must use direct IoT box temp 18C");
        assert(res.telemetry.spoilage.riskSeverity === "CATASTROPHIC", "Fish at 18C must be CATASTROPHIC");
        assert(rec && rec.deltaVsDoNothingIdr > 25_000_000, "Expected >Rp 25M rescued for fishermen");
        return `Severity=${res.telemetry.spoilage.riskSeverity}, saved +Rp ${rec.deltaVsDoNothingIdr.toLocaleString("id-ID")}`;
      }
    )
  );

  // EVAL-04: Adversarial Critic Deterministic Closed-Dock Trap Detection
  results.push(
    await runCase(
      "EVAL-04",
      "Adversarial Critic: Catch 06:00/07:00 WIB Closed-Dock Trap at 03:00 WIB",
      async () => {
        const audit = await getRunWithAuditTrail(db, sessionId, scenario1RunId);
        const proposal = audit?.run.proposalJson as
          | {
              critic?: { deterministicTrapCaught?: boolean; recommendedBuyerId?: string };
              options?: Array<{
                buyerId: string;
                buyerName: string;
                isOpenOnArrival: boolean;
                dockWaitHours: number;
                deterministicFlags: Array<{ code: string }>;
              }>;
            }
          | undefined;
        assert(proposal?.critic?.deterministicTrapCaught === true, "Critic must catch closed-dock trap");
        const trapped = proposal.options?.find((o) =>
          o.deterministicFlags.some((f) => f.code === "DOCK_CLOSED_ON_ARRIVAL")
        );
        assert(trapped, "Expected at least one option flagged DOCK_CLOSED_ON_ARRIVAL");
        assert(
          proposal.critic.recommendedBuyerId !== trapped.buyerId,
          "Critic must not recommend trapped closed-dock option over immediate open buyer"
        );
        return `Flagged ${trapped.buyerName} (wait ${trapped.dockWaitHours}h)`;
      }
    )
  );

  // EVAL-05: Deterministic Capacity Overflow Blocker
  results.push(
    await runCase(
      "EVAL-05",
      "Adversarial Critic: Block CAPACITY_EXCEEDED (3,000 kg vs 2,500 kg cap)",
      async () => {
        const smallBuyer = SEED_SECONDARY_BUYERS.find(
          (b) => b.id === "horeca-bekasi-katering"
        );
        assert(smallBuyer, "Missing horeca-bekasi-katering seed");
        const evalRes = evaluateBuyerOption({
          buyer: smallBuyer,
          commodity: "cabai_rawit",
          tonnageKg: 3000,
          effectiveCargoTempC: 35.5,
          priorSpoilagePct: 3.5,
          baselineDoNothingValueIdr: 49_000_000,
          currentHourWib: 3.0,
          routeDistanceKm: 40,
          routeDurationHours: 0.9,
          routeSource: "corridor_route_fallback",
          routeGeometry: [],
        });
        assert(evalRes.hasBlocker === true, "Must set hasBlocker=true");
        assert(
          evalRes.deterministicFlags.some((f) => f.code === "CAPACITY_EXCEEDED"),
          "Must emit CAPACITY_EXCEEDED flag"
        );
        return `Blocked 3,000 kg against ${smallBuyer.maxTonnageKg} kg cap`;
      }
    )
  );

  // EVAL-06: Server-Enforced HTTP 403 APPROVAL_REQUIRED Guard
  results.push(
    await runCase(
      "EVAL-06",
      "Server-Enforced HITL Guard: Unapproved dispatch returns HTTP 403",
      async () => {
        let caught: HttpDomainError | null = null;
        try {
          await executeHitlDispatch(db, {
            sessionId,
            runId: scenario1RunId,
            decision: "BYPASS_ATTEMPT",
            approvalConfirmed: false,
            selectedBuyerId: scenario1TopBuyerId,
          });
        } catch (err) {
          if (err instanceof HttpDomainError) caught = err;
        }
        assert(caught !== null, "Unapproved dispatch MUST throw HttpDomainError");
        assert(caught.status === 403, `Expected HTTP 403, got ${caught.status}`);
        assert(caught.code === "APPROVAL_REQUIRED", `Expected APPROVAL_REQUIRED, got ${caught.code}`);
        return `Rejected with HTTP ${caught.status} ${caught.code}`;
      }
    )
  );

  // EVAL-07: Partial Re-Plan (Skips Agents 1-2, Runs ONLY Agents 3-5, <= 5s)
  results.push(
    await runCase(
      "EVAL-07",
      "Partial Re-Plan: Exclude Option A, skip Agents 1-2, finish <= 5s",
      async () => {
        const events: AgentStreamEvent[] = [];
        const replanned = await executePartialReplan(
          db,
          {
            sessionId,
            runId: scenario1RunId,
            idempotencyKey: `eval-replan-${sessionId}`,
            managerName: "Bapak Hendra",
            reason: "Cold hub penuh, butuh pasar langsung bongkar",
            excludeBuyerIds: [scenario1TopBuyerId],
            requireImmediateUnload: true,
          },
          (evt) => events.push(evt),
          OFFLINE_DETERMINISTIC_OPTS
        );
        scenario1ReplanRecBuyerId = replanned.proposal.recommendedBuyerId;
        assert(replanned.version === 2, `Expected version 2, got ${replanned.version}`);
        assert(replanned.totalLatencyMs <= 5_000, `Exceeded 5s replan budget: ${replanned.totalLatencyMs}ms`);
        assert(
          !replanned.proposal.options.some((o) => o.buyerId === scenario1TopBuyerId),
          "Excluded buyer still appeared in v2 options"
        );
        const audit = await getRunWithAuditTrail(db, sessionId, scenario1RunId);
        const v2Traces = audit?.traces.filter((t) => t.runVersion === 2) ?? [];
        assert(
          !v2Traces.some(
            (t) =>
              t.agentName === "Weather & Route Sentinel" ||
              t.agentName === "Spoilage & Margin Hedger"
          ),
          "Agents 1-2 must NOT run during Partial Re-Plan"
        );
        return `v2 in ${replanned.totalLatencyMs}ms -> pivoted to ${replanned.proposal.options[0]?.buyerName}`;
      }
    )
  );

  // EVAL-08: Signed HITL Dispatch & 3 Operational Artifacts
  results.push(
    await runCase(
      "EVAL-08",
      "Signed HITL Dispatch: Emit wa.me, Revised Surat Jalan & 18-Farmer Slip",
      async () => {
        const dispatched = await executeHitlDispatch(db, {
          sessionId,
          runId: scenario1RunId,
          decision: "APPROVE",
          approvalConfirmed: true,
          idempotencyKey: scenario1ApproveKey,
          selectedBuyerId: scenario1ReplanRecBuyerId,
          managerName: "Bapak Hendra",
          note: "Approved in eval suite",
        });
        scenario1ApprovalId = dispatched.approvalId;
        assert(dispatched.state === "DISPATCHED", "Expected DISPATCHED state");
        assert(dispatched.artifacts.revisedDocumentCode.endsWith("-REV2"), "Expected -REV2 document code");
        assert(dispatched.artifacts.whatsappDeepLink.startsWith("https://wa.me/"), "Invalid wa.me link");
        assert(dispatched.artifacts.farmerSplitSlip.lines.length === 18, "Expected 18 farmer lines");
        return `Issued ${dispatched.artifacts.revisedDocumentCode} (${dispatched.selectedOption.buyerName})`;
      }
    )
  );

  // EVAL-09: Idempotency Replay & HTTP 409 Double-Dispatch Guard
  results.push(
    await runCase(
      "EVAL-09",
      "Idempotency Replay (200) & Double-Dispatch Guard (HTTP 409)",
      async () => {
        const replay = await executeHitlDispatch(db, {
          sessionId,
          runId: scenario1RunId,
          decision: "APPROVE",
          approvalConfirmed: true,
          idempotencyKey: scenario1ApproveKey,
          selectedBuyerId: scenario1ReplanRecBuyerId,
          managerName: "Bapak Hendra",
        });
        assert(replay.idempotentReplay === true, "Expected idempotentReplay=true");
        assert(replay.approvalId === scenario1ApprovalId, "Approval ID changed on replay");

        let conflictErr: HttpDomainError | null = null;
        try {
          await executeHitlDispatch(db, {
            sessionId,
            runId: scenario1RunId,
            decision: "APPROVE",
            approvalConfirmed: true,
            idempotencyKey: `eval-dup-${sessionId}`,
            selectedBuyerId: scenario1ReplanRecBuyerId,
            managerName: "Bapak Hendra",
          });
        } catch (err) {
          if (err instanceof HttpDomainError) conflictErr = err;
        }
        assert(conflictErr?.status === 409 && conflictErr.code === "INVALID_STATE", "Expected HTTP 409 INVALID_STATE");
        return `Replay matched ${replay.approvalId.slice(0, 8)} + duplicate blocked with HTTP 409`;
      }
    )
  );

  // EVAL-10: Exact-Integer Farmer Split Conservation across all 39 lots
  results.push(
    await runCase(
      "EVAL-10",
      "Exact-Integer Rupiah Split Conservation across 39 farmer lots",
      async () => {
        const primeTargets = [81_049_003, 39_777_779, 58_123_457];
        let totalLotsChecked = 0;
        for (let i = 0; i < SEED_SCENARIOS.length; i += 1) {
          const s = SEED_SCENARIOS[i];
          const split = calculateFarmerSplits(
            s.farmerLots.map((l, idx) => ({
              id: `lot-${idx}`,
              farmerName: l.farmerName,
              village: l.village,
              weightKg: l.weightKg,
            })),
            primeTargets[i],
            Math.floor(primeTargets[i] * 0.55)
          );
          const sum = split.lines.reduce((acc, line) => acc + line.payoutIdr, 0);
          assert(sum === primeTargets[i], `Drift detected on ${s.scenarioKey}: ${sum} !== ${primeTargets[i]}`);
          totalLotsChecked += split.lines.length;
        }
        return `0 Rp drift verified across ${totalLotsChecked} farmer lots`;
      }
    )
  );

  // EVAL-11: Open-Meteo & OSRM Resilience Fallback Tagging
  results.push(
    await runCase(
      "EVAL-11",
      "External API Resilience: Open-Meteo & OSRM Corridor Fallbacks",
      async () => {
        const w = await fetchLiveWeatherTool(
          { lat: -6.4045, lng: 107.4488, fallbackTempC: 31 },
          { forceWeatherFallback: true }
        );
        const r = await computeOsrmRouteTool(
          { fromLat: -6.4045, fromLng: 107.4488, toLat: -6.2569, toLng: 107.0928 },
          { forceOsrmFallback: true }
        );
        assert(w.source === "corridor_weather_fallback", "Wrong weather fallback tag");
        assert(r.source === "corridor_route_fallback", "Wrong route fallback tag");
        assert(r.geometry.length >= 2, "Missing fallback polyline geometry");
        return `${w.source} (${w.temperatureC}C) + ${r.source} (${r.distanceKm} km)`;
      }
    )
  );

  // EVAL-12: LLM Circuit-Breaker Failover (Gemini 3.5 Flash Lite 429 -> GPT-5 Mini)
  results.push(
    await runCase(
      "EVAL-12",
      "LLM Circuit Breaker: Gemini 3.5 Flash Lite 429 -> GPT-5 Mini Failover",
      async () => {
        const res = await runStructuredLlm({
          schema: z.object({ action: z.string(), buyer: z.string() }),
          system: "Eval test",
          prompt: "Eval test",
          fallbackBuilder: () => ({ action: "offline", buyer: "none" }),
          testHooks: {
            simulatePrimaryError: new Error("429 RESOURCE_EXHAUSTED"),
            simulateFallbackData: {
              action: "REROUTE",
              buyer: "Pasar Induk Cibitung",
            },
          },
        });
        assert(res.source === "gpt_5_mini", `Expected gpt_5_mini, got ${res.source}`);
        assert(res.failoverTriggered === true, "Expected failoverTriggered=true");
        assert(res.data.action === "REROUTE", "Unexpected failover payload");
        return `Failover active: ${res.modelName} (${res.failoverReason})`;
      }
    )
  );

  await closeDbForTests();

  const passedCount = results.filter((r) => r.passed).length;
  console.log("\n=== AlihMuat Agentic Evaluation Suite (pnpm eval:agent) ===\n");
  for (const r of results) {
    const icon = r.passed ? "[PASS]" : "[FAIL]";
    console.log(
      `${icon} ${r.id} (${String(r.latencyMs).padStart(4)}ms) | ${r.name}\n       -> ${r.detail}`
    );
  }
  console.log(
    `\nSummary: ${passedCount}/${results.length} eval cases passed.\n`
  );

  if (passedCount !== results.length) {
    process.exit(1);
  }
}

main().catch(async (err) => {
  console.error("Eval suite crashed:", err);
  await closeDbForTests();
  process.exit(1);
});
