"use client";

import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  FileText,
  Lock,
  MessageSquare,
  Printer,
  RotateCcw,
  Users,
} from "lucide-react";
import { useState } from "react";
import type { RankedBuyerOption } from "@/lib/agent/tools";
import type { RunState } from "@/lib/db-types";
import {
  formatBuyerTypeId,
  formatHourLabel,
  formatIdr,
  formatIdrCompact,
} from "@/lib/format";
import type {
  DispatchArtifacts,
  RunProposal,
  ShipmentRecord,
} from "@/types/cockpit";

interface DecisionAndOutputsProps {
  shipment: ShipmentRecord | null;
  runState: RunState | "IDLE";
  proposal: RunProposal | null;
  selectedBuyerId: string | null;
  onSelectBuyer: (buyerId: string) => void;
  onApproveDispatch: (params: {
    selectedBuyerId: string;
    managerName: string;
    note: string;
  }) => Promise<void>;
  onPartialReplan: (params: {
    excludeBuyerIds: string[];
    maxExtraFuelIdr: number | null;
    requireImmediateUnload: boolean;
    managerName: string;
    reason: string;
  }) => Promise<void>;
  onRestartFullAnalysis?: () => void;
  isSubmittingHitl: boolean;
  isStreaming: boolean;
  dispatchArtifacts: DispatchArtifacts | null;
  errorBanner: string | null;
}

export default function DecisionAndOutputs({
  shipment,
  runState,
  proposal,
  selectedBuyerId,
  onSelectBuyer,
  onApproveDispatch,
  onPartialReplan,
  onRestartFullAnalysis,
  isSubmittingHitl,
  isStreaming,
  dispatchArtifacts,
  errorBanner,
}: DecisionAndOutputsProps) {
  const [managerName, setManagerName] = useState("Bapak Hendra (Manajer Ops Koperasi)");
  const [approvalConfirmed, setApprovalConfirmed] = useState(false);
  const [showReplanForm, setShowReplanForm] = useState(false);
  const [excludeSelection, setExcludeSelection] = useState<string[]>([]);
  const [requireImmediate, setRequireImmediate] = useState(true);
  const [maxLogisticsRp, setMaxLogisticsRp] = useState<string>("");
  const [replanReason, setReplanReason] = useState(
    "Hindari lokasi yang antre atau biaya pendingin terlalu tinggi"
  );
  const [activeOutputTab, setActiveOutputTab] = useState<
    "whatsapp" | "surat_jalan" | "petani"
  >("whatsapp");
  const [copiedWa, setCopiedWa] = useState(false);

  if (!proposal) {
    return (
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
        <div className="flex items-center gap-2 text-sm font-semibold text-[var(--ink-primary)]">
          <Lock className="h-4 w-4 text-[var(--ink-muted)]" strokeWidth={1.75} />
          Gerbang Keputusan Manusia (HITL)
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-[var(--ink-secondary)]">
          Instruksi sopir, Surat Jalan Revisi, dan Slip Bagi Hasil Petani
          terkunci oleh server (HTTP 403) sampai analisis 5 agen selesai dan
          Manajer Operasional menandatangani persetujuan.
        </p>
      </div>
    );
  }

  const activeBuyerId =
    selectedBuyerId ?? proposal.recommendedBuyerId ?? proposal.options[0]?.buyerId;
  const activeOption: RankedBuyerOption | undefined = proposal.options.find(
    (o) => o.buyerId === activeBuyerId
  );
  const activeSplit = activeOption
    ? proposal.farmerSplitsByBuyerId[activeOption.buyerId]
    : undefined;

  const toggleExclude = (buyerId: string) => {
    setExcludeSelection((prev) =>
      prev.includes(buyerId)
        ? prev.filter((id) => id !== buyerId)
        : [...prev, buyerId]
    );
  };

  const handleCopyWa = async () => {
    if (!dispatchArtifacts) return;
    await navigator.clipboard.writeText(dispatchArtifacts.whatsappMessageText);
    setCopiedWa(true);
    setTimeout(() => setCopiedWa(false), 1800);
  };

  return (
    <div className="space-y-4">
      {/* Ranked Secondary Buyer Options + HITL Gate */}
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-4 py-3">
          <div>
            <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
              {runState === "DISPATCHED"
                ? "Keputusan Alih Muat Disetujui"
                : "Pilih Pembeli Sekunder & Tanda Tangan HITL"}
            </h2>
            <p className="text-xs text-[var(--ink-secondary)]">
              {proposal.totalEligibleBuyers} pembeli koridor dievaluasi
              {proposal.excludedBuyersCount > 0
                ? ` (${proposal.excludedBuyersCount} dikecualikan pada Re-Plan v${proposal.version})`
                : ""}
            </p>
          </div>
          {runState === "AWAITING_HUMAN_APPROVAL" && (
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--status-amber-border)] bg-[var(--status-amber-tint)] px-2 py-0.5 text-[11px] font-semibold text-[var(--status-amber)]">
              <Lock className="h-3 w-3" strokeWidth={2} />
              Terkunci HITL
            </span>
          )}
          {runState === "DISPATCHED" && (
            <span className="inline-flex items-center gap-1 rounded-md border border-[var(--brand-emerald-border)] bg-[var(--brand-emerald-tint)] px-2 py-0.5 text-[11px] font-semibold text-[var(--brand-emerald)]">
              <CheckCircle2 className="h-3 w-3" strokeWidth={2} />
              Dispatched
            </span>
          )}
        </div>

        {/* Option Rows */}
        <div className="divide-y divide-[var(--border-subtle)]">
          {proposal.options.length === 0 ? (
            <div className="p-4 text-xs text-[var(--ink-secondary)]">
              <p className="font-semibold text-[var(--ink-primary)]">
                Seluruh pembeli koridor untuk komoditas ini telah dikecualikan.
              </p>
              <p className="mt-1">
                Tidak ada kandidat tersisa pada Re-Plan v{proposal.version}. Jalankan
                ulang analisis untuk membuka kembali seluruh 14 pembeli koridor.
              </p>
              {onRestartFullAnalysis && (
                <button
                  type="button"
                  disabled={isStreaming}
                  onClick={onRestartFullAnalysis}
                  className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand-emerald)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--brand-emerald-hover)] disabled:opacity-45"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Ulangi Analisis Tanpa Pengecualian
                </button>
              )}
            </div>
          ) : (
            proposal.options.map((opt) => {
            const isSelected = opt.buyerId === activeBuyerId;
            const isRecommended = opt.buyerId === proposal.recommendedBuyerId;
            const critique = proposal.critic.optionCritiques.find(
              (c) => c.buyerId === opt.buyerId
            );

            return (
              <button
                key={opt.buyerId}
                type="button"
                disabled={runState === "DISPATCHED" || isStreaming}
                onClick={() => onSelectBuyer(opt.buyerId)}
                className={`block w-full px-4 py-3 text-left transition-colors ${
                  isSelected
                    ? "bg-[var(--brand-emerald-tint)]/55"
                    : "bg-white hover:bg-[var(--surface-ground)]"
                } ${runState === "DISPATCHED" ? "cursor-default" : "cursor-pointer"}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-flex h-5 w-5 items-center justify-center rounded font-mono text-xs font-bold ${
                          isSelected
                            ? "bg-[var(--brand-emerald)] text-white"
                            : "bg-[var(--surface-recessed)] text-[var(--ink-primary)]"
                        }`}
                      >
                        {opt.optionLabel}
                      </span>
                      <span className="text-xs font-bold text-[var(--ink-primary)]">
                        {opt.buyerName}
                      </span>
                      {isRecommended && (
                        <span className="rounded bg-[var(--brand-emerald-tint)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--brand-emerald)]">
                          Rekomendasi Kritikus
                        </span>
                      )}
                      {opt.hasBlocker && (
                        <span className="rounded bg-[var(--status-danger-tint)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--status-danger)]">
                          Diblokir
                        </span>
                      )}
                    </div>

                    <p className="mt-1 text-[11px] text-[var(--ink-secondary)]">
                      {formatBuyerTypeId(opt.buyerType)} · {opt.routeDistanceKm} km ·
                      Tiba{" "}
                      <span className="font-mono font-medium text-[var(--ink-primary)]">
                        {opt.arrivalLabelWib}
                      </span>{" "}
                      ·{" "}
                      {opt.isOpenOnArrival ? (
                        <span className="font-semibold text-[var(--brand-emerald)]">
                          Buka langsung
                        </span>
                      ) : (
                        <span className="font-semibold text-[var(--status-amber)]">
                          Tutup — antre {opt.dockWaitHours} jam (buka{" "}
                          {formatHourLabel(opt.openHour)})
                        </span>
                      )}
                    </p>

                    {critique && (
                      <p className="mt-1 text-[11px] leading-snug text-[var(--ink-secondary)]">
                        {critique.critiqueId}
                      </p>
                    )}
                  </div>

                  <div className="shrink-0 text-right font-mono tabular-nums">
                    <div className="text-xs font-bold text-[var(--ink-primary)]">
                      {formatIdrCompact(opt.netRecoveryIdr)}
                    </div>
                    <div
                      className={`text-[11px] font-semibold ${
                        opt.deltaVsDoNothingIdr >= 0
                          ? "text-[var(--brand-emerald)]"
                          : "text-[var(--status-danger)]"
                      }`}
                    >
                      {opt.deltaVsDoNothingIdr >= 0 ? "+" : ""}
                      {formatIdrCompact(opt.deltaVsDoNothingIdr)} vs tunggu
                    </div>
                    <div className="mt-0.5 text-[10px] text-[var(--ink-muted)]">
                      Susut {opt.spoilageAtUnloadPct}% · Logistik{" "}
                      {formatIdrCompact(opt.rerouteLogisticsCostIdr)}
                    </div>
                  </div>
                </div>
              </button>
            );
          })
          )}
        </div>

        {/* Inline HITL Sign-Off & Partial Re-Plan Controls */}
        {runState === "AWAITING_HUMAN_APPROVAL" && (
          <div className="border-t border-[var(--border-subtle)] bg-[var(--surface-ground)] p-4">
            {errorBanner && (
              <div
                role="alert"
                className="mb-3 flex items-start gap-2 rounded-lg border border-[var(--status-danger-border)] bg-[var(--status-danger-tint)] px-3 py-2 text-xs text-[var(--status-danger)]"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" strokeWidth={2} aria-hidden="true" />
                <span>{errorBanner}</span>
              </div>
            )}

            <div className="space-y-3">
              <div>
                <label
                  htmlFor="hitl-manager-name"
                  className="block text-[11px] font-semibold text-[var(--ink-secondary)]"
                >
                  Penanggung Jawab Pengalihan (Tercatat di Audit Log &amp; Surat Jalan)
                </label>
                <input
                  id="hitl-manager-name"
                  type="text"
                  value={managerName}
                  onChange={(e) => setManagerName(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[var(--border-input)] bg-white px-3 py-2 text-xs text-[var(--ink-primary)] focus:border-[var(--brand-emerald)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-emerald)]/20"
                />
              </div>

              <label className="flex cursor-pointer items-start gap-2 rounded-lg border border-[var(--border-input)] bg-white px-3 py-2 text-xs text-[var(--ink-primary)]">
                <input
                  type="checkbox"
                  checked={approvalConfirmed}
                  onChange={(e) => setApprovalConfirmed(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-[var(--brand-emerald)]"
                />
                <span>
                  Saya mengonfirmasi alih muat ke{" "}
                  <strong>{activeOption?.buyerName ?? "pembeli terpilih"}</strong>{" "}
                  dan siap menerbitkan Surat Jalan Revisi &amp; Slip Petani.
                </span>
              </label>

              <div className="flex flex-col gap-2 sm:flex-row">
                <button
                  type="button"
                  disabled={
                    !activeOption ||
                    activeOption.hasBlocker ||
                    !approvalConfirmed ||
                    !managerName.trim() ||
                    isSubmittingHitl ||
                    isStreaming
                  }
                  onClick={() => {
                    if (!activeOption) return;
                    void onApproveDispatch({
                      selectedBuyerId: activeOption.buyerId,
                      managerName,
                      note: `Disetujui Opsi ${activeOption.optionLabel} — ${activeOption.buyerName}`,
                    });
                  }}
                  className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-[var(--brand-emerald)] px-4 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[var(--brand-emerald-hover)] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <CheckCircle2 className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                  {isSubmittingHitl
                    ? "Menandatangani & Mengunci..."
                    : "Setujui & Kirim Instruksi Alih Muat"}
                </button>

                <button
                  type="button"
                  disabled={isSubmittingHitl || isStreaming}
                  onClick={() => {
                    if (!showReplanForm && activeOption) {
                      setExcludeSelection([activeOption.buyerId]);
                    }
                    setShowReplanForm((prev) => !prev);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-input)] bg-white px-3.5 py-2.5 text-xs font-semibold text-[var(--ink-primary)] transition-colors hover:bg-[var(--surface-recessed)] disabled:opacity-45"
                >
                  <RotateCcw className="h-3.5 w-3.5" strokeWidth={2} aria-hidden="true" />
                  Tolak &amp; Partial Re-Plan
                </button>
              </div>
            </div>

            {showReplanForm && (
              <div className="mt-3 rounded-lg border border-[var(--status-amber-border)] bg-white p-3.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-bold text-[var(--ink-primary)]">
                    Kendala Partial Re-Plan (Hanya Ulang Agen 3–5, ≤5 dtk)
                  </p>
                  <span className="font-mono text-[10px] text-[var(--status-info)]">
                    Telemetri Agen 1–2 dipertahankan
                  </span>
                </div>

                <div className="mt-2.5 space-y-2.5">
                  <div>
                    <p className="text-[11px] font-medium text-[var(--ink-secondary)]">
                      Kecualikan pembeli dari pencarian ulang:
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-1.5">
                      {proposal.options.map((opt) => {
                        const checked = excludeSelection.includes(opt.buyerId);
                        return (
                          <button
                            key={`ex-${opt.buyerId}`}
                            type="button"
                            aria-pressed={checked}
                            onClick={() => toggleExclude(opt.buyerId)}
                            className={`rounded-md border px-2 py-1 text-[11px] font-medium transition-colors ${
                              checked
                                ? "border-[var(--status-danger-border)] bg-[var(--status-danger-tint)] text-[var(--status-danger)]"
                                : "border-[var(--border-input)] bg-[var(--surface-ground)] text-[var(--ink-secondary)]"
                            }`}
                          >
                            {checked ? "Dikecualikan: " : ""}
                            [{opt.optionLabel}] {opt.buyerName}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <label className="flex items-center gap-2 rounded-md border border-[var(--border-input)] px-2.5 py-2 text-[11px] text-[var(--ink-primary)]">
                      <input
                        type="checkbox"
                        checked={requireImmediate}
                        onChange={(e) => setRequireImmediate(e.target.checked)}
                        className="h-3.5 w-3.5 accent-[var(--brand-emerald)]"
                      />
                      Hanya dermaga buka langsung (0j antre)
                    </label>

                    <div>
                      <label htmlFor="replan-max-logistics" className="sr-only">
                        Batas biaya logistik (Rp, opsional)
                      </label>
                      <input
                        id="replan-max-logistics"
                        type="number"
                        min={100000}
                        step={100000}
                        placeholder="Batas biaya logistik (Rp, opsional)"
                        value={maxLogisticsRp}
                        onChange={(e) => setMaxLogisticsRp(e.target.value)}
                        className="w-full rounded-md border border-[var(--border-input)] px-2.5 py-2 font-mono text-[11px] text-[var(--ink-primary)] focus:border-[var(--brand-emerald)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-emerald)]/20"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="replan-reason-input" className="sr-only">
                      Alasan penolakan untuk log audit HITL
                    </label>
                    <input
                      id="replan-reason-input"
                      type="text"
                      value={replanReason}
                      onChange={(e) => setReplanReason(e.target.value)}
                      placeholder="Alasan penolakan untuk dicatat di log audit HITL"
                      className="w-full rounded-md border border-[var(--border-input)] px-2.5 py-1.5 text-xs text-[var(--ink-primary)] focus:border-[var(--brand-emerald)] focus:outline-none focus:ring-2 focus:ring-[var(--brand-emerald)]/20"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={isStreaming}
                    onClick={() => {
                      setShowReplanForm(false);
                      setApprovalConfirmed(false);
                      void onPartialReplan({
                        excludeBuyerIds: excludeSelection,
                        maxExtraFuelIdr: maxLogisticsRp
                          ? Number(maxLogisticsRp)
                          : null,
                        requireImmediateUnload: requireImmediate,
                        managerName,
                        reason: replanReason,
                      });
                    }}
                    className="w-full rounded-lg bg-[var(--status-amber)] px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#92400E] disabled:opacity-45"
                  >
                    Jalankan Partial Re-Plan (Agen 3–5 Saja)
                  </button>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {(dispatchArtifacts || activeSplit) && (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)]">
          <div
            role="tablist"
            aria-label="Artefak Operasional Pengalihan"
            className="no-print flex border-b border-[var(--border-subtle)] px-2 pt-2"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeOutputTab === "whatsapp"}
              onClick={() => setActiveOutputTab("whatsapp")}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                activeOutputTab === "whatsapp"
                  ? "border-[var(--brand-emerald)] text-[var(--brand-emerald)]"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <MessageSquare className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              WA Sopir
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeOutputTab === "surat_jalan"}
              onClick={() => setActiveOutputTab("surat_jalan")}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                activeOutputTab === "surat_jalan"
                  ? "border-[var(--brand-emerald)] text-[var(--brand-emerald)]"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <FileText className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              Surat Jalan Revisi
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeOutputTab === "petani"}
              onClick={() => setActiveOutputTab("petani")}
              className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition-colors ${
                activeOutputTab === "petani"
                  ? "border-[var(--brand-emerald)] text-[var(--brand-emerald)]"
                  : "border-transparent text-[var(--ink-secondary)] hover:text-[var(--ink-primary)]"
              }`}
            >
              <Users className="h-3.5 w-3.5" strokeWidth={1.75} aria-hidden="true" />
              Slip Petani ({activeSplit?.lines.length ?? 0})
            </button>
          </div>

          <div className="p-4">
            {/* TAB 1: Driver WhatsApp (wa.me) */}
            {activeOutputTab === "whatsapp" && (
              <div>
                {dispatchArtifacts ? (
                  <div className="space-y-3">
                    <pre className="max-h-[240px] overflow-auto whitespace-pre-wrap rounded-lg border border-[var(--border-subtle)] bg-[var(--surface-ground)] p-3 font-mono text-[11px] leading-relaxed text-[var(--ink-primary)]">
                      {dispatchArtifacts.whatsappMessageText}
                    </pre>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={dispatchArtifacts.whatsappDeepLink}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--brand-emerald)] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[var(--brand-emerald-hover)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} />
                        Kirim ke WhatsApp Sopir (wa.me)
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleCopyWa()}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-recessed)]"
                      >
                        {copiedWa ? (
                          <Check className="h-3.5 w-3.5 text-[var(--brand-emerald)]" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" />
                        )}
                        {copiedWa ? "Tersalin" : "Salin Teks"}
                      </button>
                      <a
                        href={dispatchArtifacts.googleMapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3 py-2 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-recessed)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Navigasi Maps
                      </a>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2 text-xs text-[var(--ink-secondary)]">
                    <p className="font-semibold text-[var(--ink-primary)]">
                      Pratinjau Draf Instruksi (Terkunci sebelum tanda tangan HITL)
                    </p>
                    <p className="rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-ground)] p-3 leading-relaxed">
                      {proposal.dispatchNotes.driverInstructionId}
                    </p>
                    <p className="text-[11px] text-[var(--ink-muted)]">
                      Klik &ldquo;Setujui &amp; Kirim Instruksi Alih Muat&rdquo; di atas
                      untuk membuka tautan wa.me resmi dan kode Surat Jalan Revisi.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* TAB 2: Printable Revised Surat Jalan */}
            {activeOutputTab === "surat_jalan" && (
              <div>
                {dispatchArtifacts ? (
                  <div className="print-only-sheet space-y-3">
                    <div className="flex items-start justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
                      <div>
                        <p className="font-mono text-xs font-bold text-[var(--brand-emerald)]">
                          {dispatchArtifacts.suratJalanRevisi.revisedCode}
                        </p>
                        <h3 className="text-sm font-bold text-[var(--ink-primary)]">
                          SURAT JALAN REVISI PENGALIHAN MUATAN
                        </h3>
                        <p className="text-[11px] text-[var(--ink-secondary)]">
                          Dokumen Asal: {dispatchArtifacts.suratJalanRevisi.originalCode} ·
                          Approval ID:{" "}
                          <span className="font-mono">
                            {dispatchArtifacts.suratJalanRevisi.approvalId.slice(0, 12)}
                          </span>
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => window.print()}
                        className="no-print inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-3 py-1.5 text-xs font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-recessed)]"
                      >
                        <Printer className="h-3.5 w-3.5" />
                        Cetak / PDF
                      </button>
                    </div>

                    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-xs sm:grid-cols-2">
                      <div>
                        <dt className="text-[11px] text-[var(--ink-muted)]">Armada &amp; Sopir</dt>
                        <dd className="font-semibold text-[var(--ink-primary)]">
                          {dispatchArtifacts.suratJalanRevisi.vehiclePlate} —{" "}
                          {dispatchArtifacts.suratJalanRevisi.driverName}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[var(--ink-muted)]">Komoditas &amp; Muatan</dt>
                        <dd className="font-semibold text-[var(--ink-primary)]">
                          {dispatchArtifacts.suratJalanRevisi.commodityName} (
                          {dispatchArtifacts.suratJalanRevisi.tonnageKg.toLocaleString("id-ID")}{" "}
                          kg)
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[var(--ink-muted)]">Tujuan Awal (Dibatalkan)</dt>
                        <dd className="text-[var(--status-danger)] line-through">
                          {dispatchArtifacts.suratJalanRevisi.originalDestination}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[var(--ink-muted)]">Tujuan Baru (Resmi)</dt>
                        <dd className="font-semibold text-[var(--brand-emerald)]">
                          {dispatchArtifacts.suratJalanRevisi.revisedDestination}
                        </dd>
                      </div>
                      <div className="sm:col-span-2">
                        <dt className="text-[11px] text-[var(--ink-muted)]">Alamat Bongkar &amp; PIC</dt>
                        <dd className="text-[var(--ink-primary)]">
                          {dispatchArtifacts.suratJalanRevisi.revisedAddress} · PIC:{" "}
                          {dispatchArtifacts.suratJalanRevisi.buyerContactName} (+
                          {dispatchArtifacts.suratJalanRevisi.buyerContactPhone})
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[var(--ink-muted)]">Disetujui Oleh</dt>
                        <dd className="font-semibold text-[var(--ink-primary)]">
                          {dispatchArtifacts.suratJalanRevisi.approvedBy}
                        </dd>
                      </div>
                      <div>
                        <dt className="text-[11px] text-[var(--ink-muted)]">Estimasi Penyelamatan</dt>
                        <dd className="font-mono font-bold text-[var(--brand-emerald)] tabular-nums">
                          {formatIdr(
                            dispatchArtifacts.suratJalanRevisi.estimatedSavedVsWaitIdr
                          )}
                        </dd>
                      </div>
                    </dl>
                  </div>
                ) : (
                  <p className="text-xs text-[var(--ink-secondary)]">
                    Surat Jalan Revisi siap cetak akan diterbitkan otomatis dengan
                    tanda tangan Approval ID begitu Anda menyetujui pengalihan.
                  </p>
                )}
              </div>
            )}

            {/* TAB 3: Exact-Integer Transparent Farmer Split Slip */}
            {activeOutputTab === "petani" && activeSplit && (
              <div className="print-only-sheet space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-bold text-[var(--ink-primary)]">
                      Slip Bagi Hasil Petani / Nelayan — {shipment?.code}
                    </h3>
                    <p className="text-[11px] text-[var(--ink-secondary)]">
                      Pembagian proporsional eksak Rp 1 (Hamilton Apportionment) ·
                      Total {activeSplit.totalWeightKg.toLocaleString("id-ID")} kg
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => window.print()}
                    className="no-print inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-white px-2.5 py-1.5 text-[11px] font-semibold text-[var(--ink-primary)] hover:bg-[var(--surface-recessed)]"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Cetak Slip
                  </button>
                </div>

                <div className="max-h-[260px] overflow-auto rounded-lg border border-[var(--border-subtle)]">
                  <table className="w-full border-collapse text-left text-[11px]">
                    <thead className="sticky top-0 bg-[var(--surface-recessed)] text-[var(--ink-secondary)]">
                      <tr>
                        <th className="px-2.5 py-2 font-semibold">Petani / Desa</th>
                        <th className="px-2 py-2 text-right font-semibold">Kg</th>
                        <th className="hidden px-2 py-2 text-right font-semibold sm:table-cell">
                          Jika Tunggu
                        </th>
                        <th className="px-2 py-2 text-right font-semibold">
                          Hasil AlihMuat
                        </th>
                        <th className="px-2.5 py-2 text-right font-semibold">
                          Selamat
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[var(--border-subtle)] bg-white font-mono tabular-nums">
                      {activeSplit.lines.map((line) => (
                        <tr key={line.lotId}>
                          <td className="px-2.5 py-1.5 font-sans">
                            <span className="font-medium text-[var(--ink-primary)]">
                              {line.farmerName}
                            </span>
                            <span className="block text-[10px] text-[var(--ink-muted)]">
                              {line.village} ({line.sharePct}%)
                            </span>
                          </td>
                          <td className="px-2 py-1.5 text-right text-[var(--ink-secondary)]">
                            {line.weightKg}
                          </td>
                          <td className="hidden px-2 py-1.5 text-right text-[var(--ink-muted)] sm:table-cell">
                            {formatIdr(line.baselinePayoutIdr)}
                          </td>
                          <td className="px-2 py-1.5 text-right font-semibold text-[var(--ink-primary)]">
                            {formatIdr(line.payoutIdr)}
                          </td>
                          <td className="px-2.5 py-1.5 text-right font-semibold text-[var(--brand-emerald)]">
                            +{formatIdr(line.savedIdr)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot className="bg-[var(--brand-emerald-tint)] font-mono font-bold tabular-nums">
                      <tr>
                        <td className="px-2.5 py-2 font-sans text-[var(--ink-primary)]">
                          TOTAL ({activeSplit.lines.length} lot)
                        </td>
                        <td className="px-2 py-2 text-right">
                          {activeSplit.totalWeightKg.toLocaleString("id-ID")}
                        </td>
                        <td className="hidden px-2 py-2 text-right text-[var(--ink-secondary)] sm:table-cell">
                          {formatIdr(activeSplit.totalBaselineIdr)}
                        </td>
                        <td className="px-2 py-2 text-right text-[var(--ink-primary)]">
                          {formatIdr(activeSplit.totalNetRecoveryIdr)}
                        </td>
                        <td className="px-2.5 py-2 text-right text-[var(--brand-emerald)]">
                          +{formatIdr(activeSplit.totalSavedIdr)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
