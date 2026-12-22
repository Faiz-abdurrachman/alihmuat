# ADR 0003 — Dual-Driver PostgreSQL (`PGlite` / `postgres`) & External API Fallbacks

- **Status:** Accepted
- **Date:** 2026-12-22

## Context
During development and automated CI evaluation (`pnpm eval:agent`), contributors may not run Docker or a local PostgreSQL daemon, yet production deployment on Vercel requires Neon/Supabase PostgreSQL. Additionally, public `router.project-osrm.org` and LLM endpoints can rate-limit or time out during live judging (7–19 Jan 2027).

## Decision
1. Define a single PostgreSQL schema using `drizzle-orm/pg-core` (`src/db/schema.ts`).
2. `src/db/index.ts` selects `drizzle-orm/postgres-js` when `DATABASE_URL` begins with `postgres://` or `postgresql://`, and automatically falls back to file-backed `@electric-sql/pglite` (`.data/pglite`, or `:memory:` in Vitest) for zero-setup local development.
3. All external API calls (`Open-Meteo` 3.0s timeout, `OSRM` 2.0s timeout, `gemini-3.5-flash-lite` 8.0s timeout → `gpt-5-mini`) are wrapped with deterministic corridor cache fallbacks and explicitly tagged with their data provenance (`live` vs `fallback`) in `agent_traces` and the Technical Inspector.
4. No deprecated `gemini-2.5-*` models are permitted anywhere in the repository.

## Consequences
- **Positive:** Instant `pnpm dev`, `pnpm test`, and `pnpm eval:agent` on any laptop without Docker, 100% SQL dialect parity with Neon/Supabase production, and zero demo crashes under external API instability.
- **Trade-off:** `@electric-sql/pglite` must be listed in `serverExternalPackages` in `next.config.ts` so Turbopack/Next.js preserves its WASM runtime assets.
