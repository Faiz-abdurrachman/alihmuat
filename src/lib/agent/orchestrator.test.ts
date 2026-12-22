import { afterAll, describe, expect, it } from "vitest";
import { z } from "zod";
import { closeDbForTests, ensureDbReady } from "@/db";
import { provisionSandboxSession } from "@/db/seed";
import { runStructuredLlm } from "./llm";
import {
  executeFullCrisisRun,
  executeHitlDispatch,
  executePartialReplan,
  getRunWithAuditTrail,
  HttpDomainError,
  type AgentStreamEvent,
} from "./orchestrator";
import { computeOsrmRouteTool, fetchLiveWeatherTool } from "./tools";

describe("5-Agent Orchestrator, Partial Re-Plan, Circuit Breaker & HTTP 403 HITL Gate", () => {
  afterAll(async () => {
    await closeDbForTests();
  });

  const fastOfflineOpts = {
    forceWeatherFallback: true,
    forceOsrmFallback: true,
    llmTestHooks: { forceOfflineFallback: true },
  };

  it("executes all 5 agents for all 3 scenarios, catches dock-open trap, and locks at AWAITING_HUMAN_APPROVAL", async () => {
    const { db } = await ensureDbReady();
    const { sessionId } = await provisionSandboxSession(db);

    const scenarios = [
      "pantura_cabai",
      "bekasi_tomat_qc",
      "cipali_tongkol_iot",
    ] as const;

    for (const key of scenarios) {
      const events: AgentStreamEvent[] = [];
      const res = await executeFullCrisisRun(
        db,
        {
          sessionId,
          shipmentId: `${sessionId}:${key}`,
        },
        (evt) => events.push(evt),
        fastOfflineOpts
      );

      expect(res.state).toBe("AWAITING_HUMAN_APPROVAL");
      expect(res.version).toBe(1);
      expect(res.proposal.options.length).toBeGreaterThanOrEqual(2);
      expect(res.proposal.recommendedBuyerId).toBeTruthy();
      expect(res.totalLatencyMs).toBeLessThan(12_000);

      // Verify all 5 agents emitted start & complete events
      const completedAgents = events
        .filter((e) => e.type === "agent_complete")
        .map((e) => e.agentNumber);
      expect(completedAgents).toEqual([1, 2, 3, 4, 5]);

      // Verify exact-integer farmer split invariant on recommended buyer
      const recSplit =
        res.proposal.farmerSplitsByBuyerId[res.proposal.recommendedBuyerId];
      expect(recSplit).toBeDefined();
      const sumPayout = recSplit.lines.reduce((s, l) => s + l.payoutIdr, 0);
      expect(sumPayout).toBe(recSplit.totalNetRecoveryIdr);

      // Verify Scenario 1 & 2 catch closed-dock trap on daytime factories at 03:00 WIB
      if (key === "pantura_cabai" || key === "bekasi_tomat_qc") {
        expect(res.proposal.critic.deterministicTrapCaught).toBe(true);
      }
    }
  });

  it("blocks unapproved dispatch with HTTP 403 APPROVAL_REQUIRED and supports Partial Re-Plan (Agents 3-5 only)", async () => {
    const { db } = await ensureDbReady();
    const { sessionId } = await provisionSandboxSession(db);

    const run = await executeFullCrisisRun(
      db,
      {
        sessionId,
        shipmentId: `${sessionId}:pantura_cabai`,
      },
      undefined,
      fastOfflineOpts
    );

    // 1. Unapproved dispatch MUST fail with HTTP 403 APPROVAL_REQUIRED
    await expect(
      executeHitlDispatch(db, {
        sessionId,
        runId: run.runId,
        selectedBuyerId: run.proposal.recommendedBuyerId,
      })
    ).rejects.toMatchObject<Partial<HttpDomainError>>({
      status: 403,
      code: "APPROVAL_REQUIRED",
    });

    // 2. Partial Re-Plan excluding top buyer skips Agents 1–2 and runs ONLY Agents 3–5
    const excludedBuyerId = run.proposal.options[0].buyerId;
    const replanEvents: AgentStreamEvent[] = [];

    const replanned = await executePartialReplan(
      db,
      {
        sessionId,
        runId: run.runId,
        idempotencyKey: `replan-test-${run.runId}`,
        managerName: "Bapak Hendra (Ops Koperasi)",
        reason: "Cold hub sedang penuh antrean, cari pasar langsung bongkar",
        excludeBuyerIds: [excludedBuyerId],
        requireImmediateUnload: true,
      },
      (evt) => replanEvents.push(evt),
      fastOfflineOpts
    );

    expect(replanned.version).toBe(2);
    expect(replanned.state).toBe("AWAITING_HUMAN_APPROVAL");
    expect(replanned.totalLatencyMs).toBeLessThan(5_000);
    expect(
      replanned.proposal.options.some((o) => o.buyerId === excludedBuyerId)
    ).toBe(false);

    const skippedAgents = replanEvents
      .filter((e) => e.type === "agent_skipped")
      .map((e) => e.agentNumber);
    expect(skippedAgents).toEqual([1, 2]);

    const ranAgents = replanEvents
      .filter((e) => e.type === "agent_complete")
      .map((e) => e.agentNumber);
    expect(ranAgents).toEqual([3, 4, 5]);

    // Verify DB traces for version 2 contain ZERO Agent 1/2 entries
    const auditBeforeDispatch = await getRunWithAuditTrail(
      db,
      sessionId,
      run.runId
    );
    const v2Traces =
      auditBeforeDispatch?.traces.filter((t) => t.runVersion === 2) ?? [];
    expect(v2Traces.length).toBeGreaterThanOrEqual(4);
    expect(
      v2Traces.some(
        (t) =>
          t.agentName === "Weather & Route Sentinel" ||
          t.agentName === "Spoilage & Margin Hedger"
      )
    ).toBe(false);

    // 3. Signed HITL Approval succeeds and produces wa.me + Surat Jalan Revisi + Farmer Split Slip
    const approvalKey = `approve-${run.runId}-v2`;
    const dispatched = await executeHitlDispatch(db, {
      sessionId,
      runId: run.runId,
      decision: "APPROVE",
      approvalConfirmed: true,
      idempotencyKey: approvalKey,
      selectedBuyerId: replanned.proposal.recommendedBuyerId,
      managerName: "Bapak Hendra (Ops Koperasi)",
      note: "Disetujui alih muat malam ini",
    });

    expect(dispatched.state).toBe("DISPATCHED");
    expect(dispatched.idempotentReplay).toBe(false);
    expect(dispatched.artifacts.revisedDocumentCode).toContain("-REV2");
    expect(dispatched.artifacts.whatsappDeepLink).toContain("https://wa.me/");
    expect(dispatched.artifacts.farmerSplitSlip.lines.length).toBe(18);

    // 4. Same idempotencyKey returns safe replay
    const replayed = await executeHitlDispatch(db, {
      sessionId,
      runId: run.runId,
      decision: "APPROVE",
      approvalConfirmed: true,
      idempotencyKey: approvalKey,
      selectedBuyerId: replanned.proposal.recommendedBuyerId,
      managerName: "Bapak Hendra (Ops Koperasi)",
    });
    expect(replayed.idempotentReplay).toBe(true);
    expect(replayed.approvalId).toBe(dispatched.approvalId);

    // 5. New idempotencyKey after already DISPATCHED returns HTTP 409 INVALID_STATE
    await expect(
      executeHitlDispatch(db, {
        sessionId,
        runId: run.runId,
        decision: "APPROVE",
        approvalConfirmed: true,
        idempotencyKey: `approve-duplicate-${run.runId}`,
        selectedBuyerId: replanned.proposal.recommendedBuyerId,
        managerName: "Bapak Hendra (Ops Koperasi)",
      })
    ).rejects.toMatchObject<Partial<HttpDomainError>>({
      status: 409,
      code: "INVALID_STATE",
    });
  });

  it("triggers GPT-5 Mini circuit-breaker failover when primary Gemini throws 429", async () => {
    const TestSchema = z.object({ status: z.string(), recommendation: z.string() });
    const res = await runStructuredLlm({
      schema: TestSchema,
      system: "Test",
      prompt: "Test",
      fallbackBuilder: () => ({ status: "fallback", recommendation: "none" }),
      testHooks: {
        simulatePrimaryError: new Error("429 RESOURCE_EXHAUSTED on gemini-3.5-flash-lite"),
        simulateFallbackData: {
          status: "recovered",
          recommendation: "Pasar Induk Cibitung",
        },
      },
    });

    expect(res.source).toBe("gpt_5_mini");
    expect(res.failoverTriggered).toBe(true);
    expect(res.failoverReason).toContain("429");
    expect(res.data.recommendation).toBe("Pasar Induk Cibitung");
  });

  it("handles Open-Meteo & OSRM fallbacks deterministically with explicit source tags", async () => {
    const weather = await fetchLiveWeatherTool(
      { lat: -6.4045, lng: 107.4488, fallbackTempC: 31 },
      { forceWeatherFallback: true }
    );
    expect(weather.source).toBe("corridor_weather_fallback");
    expect(weather.temperatureC).toBe(31);

    const route = await computeOsrmRouteTool(
      { fromLat: -6.4045, fromLng: 107.4488, toLat: -6.2569, toLng: 107.0928 },
      { forceOsrmFallback: true }
    );
    expect(route.source).toBe("corridor_route_fallback");
    expect(route.distanceKm).toBeGreaterThan(20);
    expect(route.geometry.length).toBeGreaterThanOrEqual(2);
  });

  it("prevents concurrent TOCTOU double-dispatch races and rejects malformed runId UUIDs with 400", async () => {
    const { db } = await ensureDbReady();
    const { sessionId } = await provisionSandboxSession(db);

    await expect(
      executeHitlDispatch(db, {
        sessionId,
        runId: "not-a-valid-uuid",
        decision: "APPROVE",
        approvalConfirmed: true,
        idempotencyKey: "k-invalid-uuid",
        managerName: "Tester",
      })
    ).rejects.toMatchObject<Partial<HttpDomainError>>({
      status: 400,
      code: "INVALID_RUN_ID",
    });

    const run = await executeFullCrisisRun(
      db,
      { sessionId, shipmentId: `${sessionId}:bekasi_tomat_qc` },
      undefined,
      fastOfflineOpts
    );

    const optA = run.proposal.options[0];
    const optB = run.proposal.options[1] ?? optA;

    const [r1, r2] = await Promise.allSettled([
      executeHitlDispatch(db, {
        sessionId,
        runId: run.runId,
        decision: "APPROVE",
        approvalConfirmed: true,
        idempotencyKey: `race-a-${run.runId}`,
        selectedBuyerId: optA.buyerId,
        managerName: "Manager A",
      }),
      executeHitlDispatch(db, {
        sessionId,
        runId: run.runId,
        decision: "APPROVE",
        approvalConfirmed: true,
        idempotencyKey: `race-b-${run.runId}`,
        selectedBuyerId: optB.buyerId,
        managerName: "Manager B",
      }),
    ]);

    const fulfilled = [r1, r2].filter((r) => r.status === "fulfilled");
    const rejected = [r1, r2].filter((r) => r.status === "rejected");

    expect(fulfilled.length).toBe(1);
    expect(rejected.length).toBe(1);
    if (rejected[0]?.status === "rejected") {
      expect(rejected[0].reason).toMatchObject({
        status: 409,
        code: "INVALID_STATE",
      });
    }
  });

  it("enforces PostgreSQL-backed hourly hashed-IP quota across sessions while permitting judge demo_key bypass", async () => {
    const { checkAndIncrementIpQuota } = await import("@/lib/session");
    const { db } = await ensureDbReady();
    const { sessionId: s1 } = await provisionSandboxSession(db);
    const { sessionId: s2 } = await provisionSandboxSession(db);
    const testIp = `203.0.113.${Math.floor(Math.random() * 200) + 10}`;

    // Limit = 2 across two different sandbox sessions from the same IP
    const q1 = await checkAndIncrementIpQuota(db, {
      clientIp: testIp,
      sessionId: s1,
      judgeBypass: false,
      maxPerHour: 2,
    });
    const q2 = await checkAndIncrementIpQuota(db, {
      clientIp: testIp,
      sessionId: s2,
      judgeBypass: false,
      maxPerHour: 2,
    });
    const q3 = await checkAndIncrementIpQuota(db, {
      clientIp: testIp,
      sessionId: s2,
      judgeBypass: false,
      maxPerHour: 2,
    });

    expect(q1.allowed).toBe(true);
    expect(q2.allowed).toBe(true);
    expect(q3.allowed).toBe(false);

    // Judge demo_key bypass always succeeds
    const judge = await checkAndIncrementIpQuota(db, {
      clientIp: testIp,
      sessionId: s2,
      judgeBypass: true,
      maxPerHour: 2,
    });
    expect(judge.allowed).toBe(true);
  });
});
