# AlihMuat — System Architecture

> **Competition:** Tech League 2026/27 — GDGoC IPB University (Software Development Track)  
> **Theme:** *Agentic Era: Human-AI Collaboration in the Digital Economy*  
> **Domain:** Perishable Food Distribution Crisis Rerouting (West Java → Jabodetabek Corridor)

---

## 1. High-Level Overview

`AlihMuat` is a single-repository TypeScript web application built on **Next.js 16 (App Router)**, **PostgreSQL + Drizzle ORM**, **Leaflet**, **Recharts**, and **Vercel AI SDK**. It separates **deterministic domain physics & financial math** from **LLM reasoning & adversarial critique**, enforcing a backend-locked **Human-in-the-Loop (HITL)** dispatch gate.

```text
[Ops Manager Browser — Zero-Login UUID Sandbox]
        │
        ├── POST /api/runs            (Start Crisis Analysis → SSE Stream)
        ├── POST /api/runs/[id]/replan (Reject & Partial Re-Plan Agents 3–5 → SSE)
        ├── POST /api/runs/[id]/dispatch (Server-Enforced HITL Gate: HTTP 403 w/o approval_id)
        └── GET  /api/runs/[id]        (Full Run State + Agent Traces + Audit Logs)
                │
                ▼
┌──────────────────────────────────────────────────────────────────────┐
│                   5-Agent Orchestration Pipeline                     │
│                                                                      │
│  [1. Sentinel]        ──► fetch_live_weather (Open-Meteo)            │
│                           compute_osrm_route (OSRM + cache fallback) │
│  [2. Spoilage Hedger] ──► calculate_q10_spoilage (Pure TS Q10 math)  │
│  [3. Buyer Optimizer] ──► query_secondary_buyers (Postgres + OSRM)   │
│                           economics.ts (Net salvage & delta math)    │
│  [4. Split Auditor]   ──► calculate_farmer_splits (Exact-int Rp)     │
│  [5. Adversarial Critic] ► Deterministic dock/capacity/margin rules  │
│                           + LLM adversarial stress-test              │
└──────────────────────────────────────────────────────────────────────┘
                │
                ▼  State Locked: AWAITING_HUMAN_APPROVAL
┌──────────────────────────────────────────────────────────────────────┐
│            Server-Enforced HITL Guard (Postgres Transaction)         │
│  • Rejects unapproved dispatch with HTTP 403 APPROVAL_REQUIRED       │
│  • Enforces idempotency_key uniqueness (safe double-click replay)    │
│  • On REJECT_REPLAN: preserves Agents 1–2 telemetry, increments      │
│    version, re-executes ONLY Agents 3–5 in ≤5s                       │
│  • On APPROVE: transitions state → DISPATCHED, emits Driver wa.me,   │
│    printable Revised Surat Jalan, and Fair-Split Farmer Slips        │
└──────────────────────────────────────────────────────────────────────┘
```

---

## 2. Module Boundaries (Clean Separation of Concerns)

| Directory | Responsibility | Purity / Dependency Rule |
|---|---|---|
| `src/lib/domain/` | Q10 post-harvest thermal spoilage (`spoilage.ts`), net salvage economics & exact-integer farmer splits (`economics.ts`), Haversine/corridor math (`geo.ts`) | **100% pure TypeScript.** Zero LLM calls, zero DB/HTTP side effects, 100% unit-tested via Vitest. |
| `src/db/` | PostgreSQL Drizzle schema (`schema.ts`, 7 tables), dual-driver connector (`index.ts`: PGlite local dev / `postgres` Neon-Supabase prod), DDL bootstrap (`bootstrap.ts`), and corridor seed (`seed-data.ts` + `seed.ts`) | Isolated persistence layer. All state transitions and `hitl_approvals` live here. |
| `src/lib/agent/` | 6 Zod-validated tools (`tools.ts`), LLM provider circuit breaker (`llm.ts`: `gemini-3.5-flash-lite` → `gpt-5-mini`), 5-agent SSE orchestrator (`orchestrator.ts`) | LLM never computes Rupiah or spoilage arithmetic; consumes typed tool outputs only. |
| `src/app/api/` | Next.js 16 Route Handlers (`/api/session`, `/api/runs`, `/api/runs/[id]`, `/api/runs/[id]/replan`, `/api/runs/[id]/dispatch`) | Thin HTTP boundary enforcing Zod validation, rate limits, `?demo_key=` bypass, and `HTTP 403`/`409` HITL guards. |
| `src/components/` | Operational Map Cockpit (Leaflet corridor map, Glass-Box 5-Agent stream, Recharts Q10 curve, Adversarial Critic card, HITL modal, 3 Output Tabs, Judge Inspector drawer, 390px mobile tabs) | Pure presentation & SSE client; cannot bypass backend HITL state transitions. |
| `scripts/eval-agent.ts` | Automated 12-case agentic evaluation suite (`pnpm eval:agent`) | Verifies all 3 crisis scenarios, `HTTP 403` guard, opening-hour critic catch, Partial Re-Plan, idempotency, OSRM fallback, and LLM failover. |

---

## 3. Hard Latency & Resilience Budgets

- **Full Crisis Run (Agents 1–5):** Target **≤ 12 seconds** (parallel OSRM buyer routes with 2.0s timeout + max 3 fast LLM calls via `gemini-3.5-flash-lite`).
- **Partial Re-Plan (Agents 3–5 only):** Target **≤ 5 seconds** (reuses locked Weather & Spoilage telemetry from `crisis_runs`).
- **External API Resilience:**
  - `Open-Meteo` timeout 3.0s → falls back to corridor meteorological cache (`source: "corridor_weather_fallback"`).
  - `OSRM` public router timeout 2.0s → falls back to pre-calibrated Java highway corridor distance/duration (`source: "corridor_route_fallback"`).
  - Primary LLM `gemini-3.5-flash-lite` (`429`/timeout >8s) → automatic circuit-breaker failover to `gpt-5-mini`, with deterministic structured synthesis fallback if API keys are absent during offline local testing.

---

## 4. Data & Compliance Guardrails

- **Zero Login Friction:** First visit auto-provisions an isolated `sandbox_sessions` UUID stored in an `httpOnly` cookie so concurrent judges and QR voters never overwrite each other's state.
- **Synthetic & Public Reference Data:** All shipments, farmer lots, and secondary buyer profiles are synthetic data calibrated to published Indonesian horticultural/fishery post-harvest parameters (IPB University, KKP, Bapanas/PIHPS reference ranges).
- **Architecture Decision Records:** See `docs/decisions/` for explicit rationale behind every major architectural choice.
