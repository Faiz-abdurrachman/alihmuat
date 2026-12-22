"use client";

import {
  AlertTriangle,
  CheckCircle2,
  FastForward,
  Loader2,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { formatSourceBadge } from "@/lib/format";
import type { LiveAgentStepState, RunProposal } from "@/types/cockpit";

interface AgentStreamPanelProps {
  steps: LiveAgentStepState[];
  runVersion: number;
  totalLatencyMs: number | null;
  isStreaming: boolean;
  proposal: RunProposal | null;
}

function sourceToneClass(
  tone: "live" | "deterministic" | "fallback" | "ai"
): string {
  switch (tone) {
    case "live":
      return "bg-[var(--brand-emerald-tint)] text-[var(--brand-emerald)] border-[var(--brand-emerald-border)]";
    case "ai":
      return "bg-[var(--status-info-tint)] text-[var(--status-info)] border-[var(--status-info-border)]";
    case "fallback":
      return "bg-[var(--status-amber-tint)] text-[var(--status-amber)] border-[var(--status-amber-border)]";
    case "deterministic":
    default:
      return "bg-[var(--surface-recessed)] text-[var(--ink-secondary)] border-[var(--border-subtle)]";
  }
}

export default function AgentStreamPanel({
  steps,
  runVersion,
  totalLatencyMs,
  isStreaming,
  proposal,
}: AgentStreamPanelProps) {
  const critic = proposal?.critic ?? null;

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
        <div>
          <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
            Alur Sidang 5 Agen AI
          </h2>
          <p className="text-xs text-[var(--ink-secondary)]">
            Setiap agen mengeksekusi tool terverifikasi sebelum kunci HITL
          </p>
        </div>
        <div className="flex items-center gap-2 font-mono text-[11px] tabular-nums">
          {runVersion > 1 && (
            <span className="rounded bg-[var(--status-info-tint)] px-2 py-0.5 font-semibold text-[var(--status-info)]">
              Re-Plan v{runVersion}
            </span>
          )}
          {totalLatencyMs !== null && (
            <span className="rounded bg-[var(--surface-recessed)] px-2 py-0.5 text-[var(--ink-secondary)]">
              {(totalLatencyMs / 1000).toFixed(2)} dtk
            </span>
          )}
          {isStreaming && (
            <span className="inline-flex items-center gap-1 rounded bg-[var(--brand-emerald-tint)] px-2 py-0.5 font-medium text-[var(--brand-emerald)]">
              <Loader2 className="h-3 w-3 animate-spin" strokeWidth={2} />
              Live SSE
            </span>
          )}
        </div>
      </div>

      <ol
        aria-live="polite"
        aria-label="Status eksekusi 5 agen AI"
        className="divide-y divide-[var(--border-subtle)]"
      >
        {steps.map((step) => {
          return (
            <li key={step.agentNumber} className="px-4 py-2.5">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-start gap-2.5">
                  <div className="mt-0.5 shrink-0">
                    {step.status === "running" && (
                      <Loader2
                        className="h-4 w-4 animate-spin text-[var(--brand-emerald)]"
                        strokeWidth={2}
                      />
                    )}
                    {step.status === "done" && (
                      <CheckCircle2
                        className="h-4 w-4 text-[var(--brand-emerald)]"
                        strokeWidth={2}
                      />
                    )}
                    {step.status === "skipped" && (
                      <FastForward
                        className="h-4 w-4 text-[var(--status-info)]"
                        strokeWidth={2}
                      />
                    )}
                    {step.status === "idle" && (
                      <span className="flex h-4 w-4 items-center justify-center rounded-full border border-[var(--border-strong)] font-mono text-[10px] font-semibold text-[var(--ink-muted)]">
                        {step.agentNumber}
                      </span>
                    )}
                  </div>

                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-[var(--ink-primary)]">
                        {step.agentNumber}. {step.agentName}
                      </span>
                      {step.status === "skipped" && (
                        <span className="rounded border border-[var(--status-info-border)] bg-[var(--status-info-tint)] px-1.5 py-0.5 font-mono text-[10px] font-medium text-[var(--status-info)]">
                          Pakai Ulang v{step.reusedFromVersion ?? 1}
                        </span>
                      )}
                    </div>

                    <p className="mt-0.5 text-xs leading-snug text-[var(--ink-secondary)]">
                      {step.headlineId ?? step.descriptionId}
                    </p>

                    {step.tools.length > 0 && (
                      <div className="mt-1.5 space-y-1">
                        {step.tools.map((t, i) => {
                          const badge = formatSourceBadge(t.source);
                          return (
                            <div
                              key={`${t.toolName}-${i}`}
                              className="rounded-md bg-[var(--surface-ground)] px-2.5 py-1.5 text-[11px]"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="font-mono font-medium text-[var(--ink-primary)]">
                                  {t.toolName}()
                                </span>
                                <div className="flex items-center gap-1.5">
                                  <span
                                    className={`rounded border px-1.5 py-0.5 font-mono text-[10px] ${sourceToneClass(
                                      badge.tone
                                    )}`}
                                  >
                                    {badge.label}
                                  </span>
                                  <span className="font-mono text-[10px] text-[var(--ink-muted)] tabular-nums">
                                    {t.latencyMs}ms
                                  </span>
                                </div>
                              </div>
                              <p className="mt-0.5 text-[11px] leading-snug text-[var(--ink-secondary)]">
                                {t.summaryId}
                              </p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {typeof step.latencyMs === "number" && (
                  <span className="shrink-0 font-mono text-[11px] text-[var(--ink-muted)] tabular-nums">
                    {step.latencyMs}ms
                  </span>
                )}
              </div>
            </li>
          );
        })}
      </ol>

      {/* Adversarial Critic Highlight Verdict */}
      {critic && (
        <div
          className={`border-t px-4 py-3 ${
            critic.verdict === "NO_SAFE_OPTION"
              ? "border-[var(--status-danger-border)] bg-[var(--status-danger-tint)]"
              : critic.deterministicTrapCaught
                ? "border-[var(--status-amber-border)] bg-[var(--status-amber-tint)]"
                : "border-[var(--brand-emerald-border)] bg-[var(--brand-emerald-tint)]"
          }`}
        >
          <div className="flex items-start gap-2.5">
            {critic.verdict === "NO_SAFE_OPTION" ? (
              <ShieldAlert
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-danger)]"
                strokeWidth={2}
              />
            ) : critic.deterministicTrapCaught ? (
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--status-amber)]"
                strokeWidth={2}
              />
            ) : (
              <ShieldCheck
                className="mt-0.5 h-4 w-4 shrink-0 text-[var(--brand-emerald)]"
                strokeWidth={2}
              />
            )}

            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[var(--ink-primary)]">
                  Putusan Adversarial Critic
                </span>
                <span className="font-mono text-[11px] font-semibold text-[var(--ink-secondary)] tabular-nums">
                  Keyakinan {critic.confidenceScore}% ·{" "}
                  {formatSourceBadge(critic.llmSource).label}
                </span>
              </div>
              <p className="mt-1 text-xs leading-relaxed text-[var(--ink-primary)]">
                {critic.headlineChallengeId}
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
