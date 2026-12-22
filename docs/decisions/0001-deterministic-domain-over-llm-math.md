# ADR 0001 — Deterministic Domain Engine Separated from LLM Reasoning

- **Status:** Accepted
- **Date:** 2026-12-22

## Context
Large Language Models frequently hallucinate compound exponential math (Q10 Arrhenius/post-harvest decay), Rupiah net-margin subtractions, and proportional farmer payout rounding. In perishable food rerouting, a 10% arithmetic error can recommend a money-losing detour or shortchange smallholder farmers.

## Decision
1. All physical spoilage kinetics (`src/lib/domain/spoilage.ts`) and financial/payout computations (`src/lib/domain/economics.ts`) MUST execute as pure, side-effect-free TypeScript functions covered by Vitest unit tests.
2. Farmer payout distribution MUST use largest-remainder exact-integer Rupiah allocation so that `SUM(farmer_payouts) === net_recovery_idr` down to the exact Rp 1.
3. Hard operational constraints in the Adversarial Critic (receiving dock opening hours vs ETA, buyer tonnage capacity, and negative net delta vs do-nothing) MUST run deterministically before LLM critique synthesis.
4. LLMs (`gemini-3.5-flash-lite` with `gpt-5-mini` failover) are restricted strictly to contextual risk synthesis, adversarial edge-case reasoning, and concise Indonesian operational dispatch phrasing.

## Consequences
- **Positive:** Zero arithmetic hallucination, sub-150ms tool execution for Agents 2–4, predictable ≤12s end-to-end latency, and trivially explainable math during technical Q&A.
- **Trade-off:** Commodity thermal parameters (`Q10`, `T_ref`, `shelf_life_ref_h`) are curated for the 3 corridor commodities rather than dynamically inferred for arbitrary exotic produce.
