"use client";

import { ShieldAlert, Terminal, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { formatSourceBadge } from "@/lib/format";
import type { RunAuditResponse } from "@/types/cockpit";

interface AuditInspectorDrawerProps {
  open: boolean;
  onClose: () => void;
  audit: RunAuditResponse | null;
  runId: string | null;
  sessionId: string | null;
}

export default function AuditInspectorDrawer({
  open,
  onClose,
  audit,
  runId,
  sessionId,
}: AuditInspectorDrawerProps) {
  const [probeResult, setProbeResult] = useState<{
    status: number;
    body: unknown;
  } | null>(null);
  const [isProbing, setIsProbing] = useState(false);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!open) return;
    closeButtonRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const totalCostIdr =
    audit?.traces.reduce((sum, t) => sum + (t.estimatedCostIdr ?? 0), 0) ?? 0;
  const totalTokens =
    audit?.traces.reduce(
      (sum, t) => sum + (t.tokensIn ?? 0) + (t.tokensOut ?? 0),
      0
    ) ?? 0;

  const runHttp403Probe = async () => {
    if (!runId) return;
    setIsProbing(true);
    try {
      const res = await fetch(`/api/runs/${runId}/dispatch`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision: "BYPASS_TEST",
          approvalConfirmed: false,
        }),
      });
      const json = await res.json().catch(() => ({}));
      setProbeResult({ status: res.status, body: json });
    } finally {
      setIsProbing(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[1000] flex justify-end bg-[#141D18]/45 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label="Inspektor Audit & Log Tool"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex h-full w-full max-w-2xl flex-col bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-4">
          <div className="flex items-center gap-2">
            <Terminal className="h-4 w-4 text-[var(--brand-emerald)]" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-bold text-[var(--ink-primary)]">
                Inspektor Audit &amp; Tool Logs (Mode Juri)
              </h2>
              <p className="font-mono text-[11px] text-[var(--ink-muted)]">
                Sandbox: {sessionId ? sessionId.slice(0, 13) : "—"} · Run:{" "}
                {runId ? runId.slice(0, 13) : "belum berjalan"}
              </p>
            </div>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Tutup inspektor"
            className="rounded-lg p-1.5 text-[var(--ink-secondary)] hover:bg-[var(--surface-recessed)] focus-visible:outline-2 focus-visible:outline-[var(--brand-emerald)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Live HTTP 403 Backend Security Probe */}
          <div className="rounded-xl border border-[var(--status-amber-border)] bg-[var(--status-amber-tint)] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ShieldAlert className="h-4 w-4 text-[var(--status-amber)]" />
                <span className="text-xs font-bold text-[var(--ink-primary)]">
                  Uji Keamanan Backend HITL (HTTP 403 Live Probe)
                </span>
              </div>
              <button
                type="button"
                disabled={!runId || isProbing}
                onClick={() => void runHttp403Probe()}
                className="rounded-md bg-[var(--ink-primary)] px-3 py-1.5 font-mono text-[11px] font-semibold text-white hover:bg-[#23332B] disabled:opacity-40"
              >
                {isProbing ? "Mengirim..." : "POST /dispatch (Tanpa Approval)"}
              </button>
            </div>
            <p className="mt-1.5 text-[11px] text-[var(--ink-secondary)]">
              Membuktikan bahwa penguncian HITL berada di server PostgreSQL, bukan
              sekadar tombol UI.
            </p>
            {probeResult && (
              <pre className="mt-2 overflow-x-auto rounded-md bg-[#141D18] p-2.5 font-mono text-[11px] text-[#E8F5EF]">
                {`HTTP ${probeResult.status}\n${JSON.stringify(
                  probeResult.body,
                  null,
                  2
                )}`}
              </pre>
            )}
          </div>

          {/* Summary Telemetry */}
          {audit ? (
            <>
              <div className="grid grid-cols-3 gap-2.5 font-mono text-xs tabular-nums">
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-ground)] p-2.5">
                  <span className="block font-sans text-[10px] text-[var(--ink-muted)]">
                    Status &amp; Versi
                  </span>
                  <span className="mt-0.5 block font-bold text-[var(--ink-primary)]">
                    {audit.run.state} (v{audit.run.version})
                  </span>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-ground)] p-2.5">
                  <span className="block font-sans text-[10px] text-[var(--ink-muted)]">
                    Total Trace &amp; Token
                  </span>
                  <span className="mt-0.5 block font-bold text-[var(--ink-primary)]">
                    {audit.traces.length} calls · {totalTokens} tok
                  </span>
                </div>
                <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-ground)] p-2.5">
                  <span className="block font-sans text-[10px] text-[var(--ink-muted)]">
                    Estimasi Biaya LLM
                  </span>
                  <span className="mt-0.5 block font-bold text-[var(--brand-emerald)]">
                    Rp {totalCostIdr.toFixed(1)}
                  </span>
                </div>
              </div>

              {/* HITL Approvals Audit Table */}
              <div>
                <h3 className="text-xs font-bold text-[var(--ink-primary)]">
                  Catatan Persetujuan HITL (`hitl_approvals`)
                </h3>
                {audit.approvals.length === 0 ? (
                  <p className="mt-1 text-xs text-[var(--ink-muted)]">
                    Belum ada keputusan manusia yang ditandatangani.
                  </p>
                ) : (
                  <div className="mt-2 space-y-2">
                    {audit.approvals.map((app) => (
                      <div
                        key={app.id}
                        className="rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-ground)] p-2.5 text-xs"
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-[11px]">
                          <span
                            className={`font-bold ${
                              app.decision === "APPROVE"
                                ? "text-[var(--brand-emerald)]"
                                : "text-[var(--status-amber)]"
                            }`}
                          >
                            {app.decision} (v{app.runVersion})
                          </span>
                          <span className="text-[var(--ink-muted)]">
                            {new Date(app.approvedAt).toLocaleTimeString("id-ID")} WIB
                          </span>
                        </div>
                        <p className="mt-1 font-medium text-[var(--ink-primary)]">
                          {app.managerName} — {app.reasonOrConstraints}
                        </p>
                        <p className="mt-0.5 font-mono text-[10px] text-[var(--ink-muted)]">
                          idempotency_key: {app.idempotencyKey}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Raw Persisted Agent Traces */}
              <div>
                <h3 className="text-xs font-bold text-[var(--ink-primary)]">
                  Jejak Eksekusi Tool (`agent_traces`)
                </h3>
                <div className="mt-2 space-y-2">
                  {audit.traces.map((trace) => (
                    <details
                      key={trace.id}
                      className="rounded-lg border border-[var(--border-subtle)] bg-white"
                    >
                      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-[var(--surface-ground)]">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="rounded bg-[var(--surface-recessed)] px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                            v{trace.runVersion}.#{trace.stepOrder}
                          </span>
                          <span className="font-semibold text-[var(--ink-primary)]">
                            {trace.agentName}
                          </span>
                          <span className="font-mono text-[11px] text-[var(--brand-emerald)]">
                            {trace.toolName}()
                          </span>
                        </div>
                        <div className="flex items-center gap-2 font-mono text-[10px] text-[var(--ink-muted)] tabular-nums">
                          <span>{formatSourceBadge(trace.source).label}</span>
                          <span>{trace.latencyMs}ms</span>
                        </div>
                      </summary>
                      <div className="grid grid-cols-1 gap-2 border-t border-[var(--border-subtle)] bg-[var(--surface-ground)] p-3 font-mono text-[10px] sm:grid-cols-2">
                        <div>
                          <span className="mb-1 block font-bold text-[var(--ink-secondary)]">
                            INPUT
                          </span>
                          <pre className="max-h-40 overflow-auto rounded bg-white p-2 text-[var(--ink-primary)]">
                            {JSON.stringify(trace.inputJson, null, 2)}
                          </pre>
                        </div>
                        <div>
                          <span className="mb-1 block font-bold text-[var(--ink-secondary)]">
                            OUTPUT
                          </span>
                          <pre className="max-h-40 overflow-auto rounded bg-white p-2 text-[var(--ink-primary)]">
                            {JSON.stringify(trace.outputJson, null, 2)}
                          </pre>
                        </div>
                      </div>
                    </details>
                  ))}
                </div>
              </div>
            </>
          ) : (
            <p className="text-xs text-[var(--ink-secondary)]">
              Jalankan salah satu skenario krisis terlebih dahulu untuk melihat jejak
              SQL, API cuaca, rute OSRM, dan audit HITL di sini.
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
