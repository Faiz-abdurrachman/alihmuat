<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->

## AlihMuat Engineering Guardrails

1. **Deterministic Domain Separation (`ADR 0001`):** Never delegate Q10 thermal spoilage math, net salvage Rupiah arithmetic, or exact-integer farmer split distribution to an LLM. All calculations live in `src/lib/domain/` and must pass `pnpm test`.
2. **Server-Enforced HITL (`ADR 0002`):** `POST /api/runs/[id]/dispatch` must always verify persisted state `AWAITING_HUMAN_APPROVAL`, signed `APPROVE` decision, and `idempotency_key` (`HTTP 403 APPROVAL_REQUIRED` / `HTTP 409 INVALID_STATE`).
3. **Model & API Guardrails (`ADR 0003`):** Never use deprecated `gemini-2.5-*` models. Use `gemini-3.5-flash-lite` with `gpt-5-mini` circuit-breaker failover. Wrap `Open-Meteo` and `OSRM` with hard timeouts + deterministic corridor fallbacks.
4. **Verification Gate:** Run `pnpm verify` (`typecheck && lint && test`) after every milestone. Never add `Co-Authored-By` AI trailers to git commits.

