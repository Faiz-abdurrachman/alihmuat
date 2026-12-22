# ADR 0002 — Server-Enforced HITL Gate (`HTTP 403`) & Partial Re-Plan Loop

- **Status:** Accepted
- **Date:** 2026-12-22

## Context
Many hackathon "Human-in-the-Loop" demos only render a client-side confirmation modal while allowing the dispatch endpoint to execute without backend verification, or force users to restart the entire pipeline from scratch when rejecting an AI recommendation.

## Decision
1. Every crisis run terminates Agent 5 in persisted PostgreSQL state `AWAITING_HUMAN_APPROVAL`.
2. `POST /api/runs/[id]/dispatch` MUST reject any request lacking a valid signed `APPROVE` record or `idempotency_key` with `HTTP 403 APPROVAL_REQUIRED`, and reject invalid state transitions with `HTTP 409 INVALID_STATE`.
3. `POST /api/runs/[id]/replan` records a `REJECT_REPLAN` decision with explicit operator constraints (e.g., excluded buyer IDs, max extra fuel Rupiah, minimum net recovery), increments `crisis_runs.version`, **skips Agents 1–2** by reusing persisted weather/spoilage telemetry, and streams **only Agents 3–5** back to `AWAITING_HUMAN_APPROVAL` within ≤5 seconds.

## Consequences
- **Positive:** Directly testable via `curl`, Vitest, and `pnpm eval:agent`; impossible to bypass via browser DevTools; Partial Re-Plan makes live interactive judging fast and dramatic.
- **Trade-off:** Requires strict state-machine locking in PostgreSQL and idempotency-key deduplication for double-clicks.
