"use client";

import {
  Area,
  AreaChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import type { RankedBuyerOption } from "@/lib/agent/tools";
import { formatIdrCompact } from "@/lib/format";
import { COMMODITY_PROFILES, type SpoilageResult } from "@/lib/domain/spoilage";

interface SpoilageChartProps {
  spoilage: SpoilageResult | null;
  selectedOption: RankedBuyerOption | null;
}

export default function SpoilageChart({
  spoilage,
  selectedOption,
}: SpoilageChartProps) {
  if (!spoilage) {
    return (
      <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
            Kurva Laju Pembusukan Termal Q10
          </h2>
          <span className="font-mono text-[11px] text-[var(--ink-muted)]">
            Model Deterministik FAO / IPB
          </span>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-[var(--ink-secondary)]">
          Jalankan analisis 5 agen untuk memetakan kurva susut pangan per jam
          berdasarkan suhu aktual koridor, dibandingkan titik bongkar pembeli
          sekunder.
        </p>
      </div>
    );
  }

  const profile = COMMODITY_PROFILES[spoilage.commodity];
  const rerouteHour = selectedOption ? selectedOption.totalRerouteHours : null;
  const doNothingHour = spoilage.totalDoNothingHours;

  return (
    <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--surface-panel)] p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-[var(--ink-primary)]">
            Kurva Susut Termal Q10 — {spoilage.commodityName}
          </h2>
          <p className="mt-0.5 text-xs text-[var(--ink-secondary)]">
            Suhu efektif{" "}
            <span className="font-mono font-semibold text-[var(--ink-primary)]">
              {spoilage.effectiveCargoTempC}°C
            </span>{" "}
            (Q10 = {profile.q10}, akselerasi {spoilage.q10Factor}×) → susut{" "}
            <span className="font-mono font-semibold text-[var(--status-danger)]">
              {spoilage.hourlyDecayRatePct}%/jam
            </span>
          </p>
        </div>

        <div className="flex items-center gap-2 font-mono text-xs tabular-nums">
          <div className="rounded-md bg-[var(--status-danger-tint)] px-2.5 py-1 text-[var(--status-danger)]">
            Tunggu: {spoilage.projectedSpoilagePct}% (rugi{" "}
            {formatIdrCompact(spoilage.baselineLossIdr)})
          </div>
          {selectedOption && (
            <div className="rounded-md bg-[var(--brand-emerald-tint)] px-2.5 py-1 text-[var(--brand-emerald)]">
              AlihMuat: {selectedOption.spoilageAtUnloadPct}%
            </div>
          )}
        </div>
      </div>

      <div className="mt-3 h-[210px] w-full min-w-[200px]">
        <ResponsiveContainer width="100%" height={210} minWidth={180}>
          <AreaChart
            data={spoilage.spoilageCurve}
            margin={{ top: 14, right: 20, left: -10, bottom: 2 }}
          >
            <defs>
              <linearGradient id="spoilageRedFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#C82829" stopOpacity={0.22} />
                <stop offset="95%" stopColor="#C82829" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#E4E9E3" />
            <XAxis
              dataKey="hour"
              type="number"
              domain={[0, "dataMax"]}
              tickCount={7}
              tick={{ fontSize: 11, fill: "#4A5850" }}
              tickFormatter={(v) => `${Number(v).toFixed(0)}j`}
              stroke="#C2CBC0"
            />
            <YAxis
              domain={[0, 100]}
              tick={{ fontSize: 11, fill: "#4A5850" }}
              tickFormatter={(v) => `${v}%`}
              stroke="#C2CBC0"
            />
            <Tooltip
              contentStyle={{
                backgroundColor: "#FFFFFF",
                borderColor: "#DCE1DA",
                borderRadius: "8px",
                fontSize: "12px",
                color: "#141D18",
              }}
              formatter={(value, name) => {
                const num = Number(value ?? 0);
                if (name === "spoilagePct") {
                  return [`${num}% susut`, "Proyeksi Susut"];
                }
                return [formatIdrCompact(num), "Nilai Tersisa"];
              }}
              labelFormatter={(h) => `Jam ke-${h} sejak gangguan`}
            />
            <ReferenceLine
              y={profile.retailRejectPct}
              stroke="#B45309"
              strokeDasharray="4 4"
              label={{
                value: `Batas Retur Ritel (${profile.retailRejectPct}%)`,
                position: "insideTopRight",
                fill: "#B45309",
                fontSize: 10,
              }}
            />
            {rerouteHour !== null && (
              <ReferenceLine
                x={rerouteHour}
                stroke="#0F6E4A"
                strokeWidth={2}
                label={{
                  value: `Bongkar (${rerouteHour}j)`,
                  position: "insideTopLeft",
                  dx: 6,
                  fill: "#0F6E4A",
                  fontSize: 10,
                }}
              />
            )}
            <ReferenceLine
              x={doNothingHour}
              stroke="#C82829"
              strokeWidth={2}
              strokeDasharray="3 3"
              label={{
                value: `Tunggu (${doNothingHour}j)`,
                position: "insideBottomRight",
                dx: -6,
                fill: "#C82829",
                fontSize: 10,
              }}
            />
            <Area
              type="monotone"
              dataKey="spoilagePct"
              stroke="#C82829"
              strokeWidth={2.2}
              fill="url(#spoilageRedFill)"
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}
