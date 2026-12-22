"use client";

import L from "leaflet";
import { useEffect, useMemo } from "react";
import {
  MapContainer,
  Marker,
  Polyline,
  Popup,
  TileLayer,
  useMap,
} from "react-leaflet";
import type { RankedBuyerOption } from "@/lib/agent/tools";
import { formatBuyerTypeId, formatIdrCompact } from "@/lib/format";
import type {
  RunProposal,
  RunTelemetry,
  SecondaryBuyerRecord,
  ShipmentRecord,
} from "@/types/cockpit";
import type { RunState } from "@/lib/db-types";

interface CorridorMapProps {
  shipment: ShipmentRecord | null;
  allBuyers: SecondaryBuyerRecord[];
  telemetry: RunTelemetry | null;
  proposal: RunProposal | null;
  runState: RunState | "IDLE";
  selectedBuyerId: string | null;
  onSelectBuyer: (buyerId: string) => void;
}

function createPinIcon(opts: {
  bg: string;
  border: string;
  label: string;
  size?: number;
  pulse?: boolean;
}) {
  const size = opts.size ?? 28;
  const pulseHtml = opts.pulse
    ? `<span class="crisis-pulse-ring" style="position:absolute;inset:-6px;border-radius:9999px;border:2px solid ${opts.bg};"></span>`
    : "";

  return L.divIcon({
    className: "alihmuat-custom-pin",
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    popupAnchor: [0, -size / 2],
    html: `<div style="position:relative;width:${size}px;height:${size}px;display:flex;align-items:center;justify-content:center;">
      ${pulseHtml}
      <div style="position:relative;width:${size}px;height:${size}px;border-radius:9999px;background:${opts.bg};border:2px solid ${opts.border};color:#ffffff;font-weight:700;font-size:${size > 26 ? 11 : 10}px;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(20,29,24,0.28);font-family:var(--font-jakarta-sans),sans-serif;">
        ${opts.label}
      </div>
    </div>`,
  });
}

function FitCorridorBounds({
  points,
}: {
  points: [number, number][];
}) {
  const map = useMap();

  useEffect(() => {
    const container = map.getContainer();
    const observer = new ResizeObserver(() => {
      if (container.clientWidth > 0 && container.clientHeight > 0) {
        map.invalidateSize({ animate: false });
      }
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, [map]);

  useEffect(() => {
    if (points.length === 0) return;
    const bounds = L.latLngBounds(points);
    map.fitBounds(bounds, { padding: [44, 44], maxZoom: 11, animate: true });
  }, [map, points]);

  return null;
}

export default function CorridorMap({
  shipment,
  allBuyers,
  telemetry,
  proposal,
  runState,
  selectedBuyerId,
  onSelectBuyer,
}: CorridorMapProps) {
  const selectedOption: RankedBuyerOption | null = useMemo(() => {
    if (!proposal) return null;
    return (
      proposal.options.find((o) => o.buyerId === selectedBuyerId) ??
      proposal.options.find((o) => o.buyerId === proposal.recommendedBuyerId) ??
      proposal.options[0] ??
      null
    );
  }, [proposal, selectedBuyerId]);

  const candidateBuyerIds = useMemo(
    () => new Set(proposal?.options.map((o) => o.buyerId) ?? []),
    [proposal]
  );

  const boundsPoints = useMemo<[number, number][]>(() => {
    if (!shipment) {
      return [
        [-6.85, 106.8],
        [-6.15, 108.4],
      ];
    }
    const pts: [number, number][] = [
      [shipment.originLat, shipment.originLng],
      [shipment.defaultTriggerLat, shipment.defaultTriggerLng],
      [shipment.destLat, shipment.destLng],
    ];
    if (proposal) {
      for (const opt of proposal.options) {
        pts.push([opt.lat, opt.lng]);
      }
    }
    return pts;
  }, [shipment, proposal]);

  const originToTriggerLine = useMemo<[number, number][]>(() => {
    if (telemetry?.originToTriggerRoute.geometry?.length) {
      return telemetry.originToTriggerRoute.geometry;
    }
    if (!shipment) return [];
    return [
      [shipment.originLat, shipment.originLng],
      [shipment.defaultTriggerLat, shipment.defaultTriggerLng],
    ];
  }, [telemetry, shipment]);

  const disruptedOriginalLine = useMemo<[number, number][]>(() => {
    if (telemetry?.triggerToOriginalDestRoute.geometry?.length) {
      return telemetry.triggerToOriginalDestRoute.geometry;
    }
    if (!shipment) return [];
    return [
      [shipment.defaultTriggerLat, shipment.defaultTriggerLng],
      [shipment.destLat, shipment.destLng],
    ];
  }, [telemetry, shipment]);

  const originIcon = useMemo(
    () =>
      createPinIcon({
        bg: "#141D18",
        border: "#FFFFFF",
        label: "A",
        size: 26,
      }),
    []
  );

  const crisisIcon = useMemo(
    () =>
      createPinIcon({
        bg: "#C82829",
        border: "#FFFFFF",
        label: "!",
        size: 30,
        pulse: runState !== "DISPATCHED",
      }),
    [runState]
  );

  const originalDestIcon = useMemo(
    () =>
      createPinIcon({
        bg: "#66756D",
        border: "#FFFFFF",
        label: "X",
        size: 24,
      }),
    []
  );

  const subtleBuyerIcon = useMemo(
    () =>
      createPinIcon({
        bg: "#94A39B",
        border: "#FFFFFF",
        label: "•",
        size: 16,
      }),
    []
  );

  return (
    <div className="relative h-[360px] w-full overflow-hidden rounded-xl border border-[var(--border-subtle)] bg-[#E9EEEA] lg:h-[430px]">
      <MapContainer
        center={[-6.48, 107.42]}
        zoom={9}
        scrollWheelZoom={false}
        className="h-full w-full"
      >
        <TileLayer
          attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
          url="https://tile.openstreetmap.org/{z}/{x}/{y}.png"
          maxZoom={18}
        />

        <FitCorridorBounds points={boundsPoints} />

        {/* Driven corridor segment (Origin -> Crisis Point) */}
        {originToTriggerLine.length >= 2 && (
          <Polyline
            positions={originToTriggerLine}
            pathOptions={{
              color: "#33413B",
              weight: 3.5,
              opacity: 0.75,
            }}
          />
        )}

        {/* Disrupted Original Route (RED) */}
        {disruptedOriginalLine.length >= 2 && (
          <Polyline
            positions={disruptedOriginalLine}
            pathOptions={{
              color: "#C82829",
              weight: runState === "DISPATCHED" ? 2.5 : 4,
              opacity: runState === "DISPATCHED" ? 0.35 : 0.85,
              dashArray: "8 7",
            }}
          />
        )}

        {/* Non-selected candidate secondary buyer routes */}
        {proposal?.options
          .filter((o) => o.buyerId !== selectedOption?.buyerId)
          .map((opt) => (
            <Polyline
              key={`alt-${opt.buyerId}`}
              positions={opt.routeGeometry}
              pathOptions={{
                color: opt.hasBlocker
                  ? "#C82829"
                  : opt.deterministicFlags.length > 0
                    ? "#B45309"
                    : "#66756D",
                weight: 2.5,
                opacity: 0.45,
                dashArray: "4 6",
              }}
            />
          ))}

        {/* Active / Approved Reroute Line (GREEN) */}
        {selectedOption && selectedOption.routeGeometry.length >= 2 && (
          <Polyline
            positions={selectedOption.routeGeometry}
            pathOptions={{
              color: "#0F6E4A",
              weight: runState === "DISPATCHED" ? 5.5 : 4.5,
              opacity: 0.95,
              dashArray: runState === "DISPATCHED" ? undefined : "10 6",
            }}
          />
        )}

        {/* Origin Marker */}
        {shipment && (
          <Marker
            position={[shipment.originLat, shipment.originLng]}
            icon={originIcon}
          >
            <Popup>
              <div className="text-xs leading-snug">
                <p className="font-bold text-[#141D18]">Titik Muat Asal</p>
                <p className="text-[#4A5850]">{shipment.originName}</p>
                <p className="mt-1 font-mono text-[11px] text-[#66756D]">
                  {shipment.code} · {shipment.vehiclePlate}
                </p>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Crisis Point Marker */}
        {shipment && (
          <Marker
            position={[shipment.defaultTriggerLat, shipment.defaultTriggerLng]}
            icon={crisisIcon}
          >
            <Popup>
              <div className="text-xs leading-snug">
                <p className="font-bold text-[#C82829]">Titik Gangguan</p>
                <p className="text-[#141D18]">{shipment.defaultTriggerLabel}</p>
                {telemetry && (
                  <p className="mt-1 font-mono text-[11px] text-[#4A5850]">
                    Cuaca {telemetry.weather.temperatureC}°C · Susut{" "}
                    {telemetry.spoilage.hourlyDecayRatePct}%/jam
                  </p>
                )}
              </div>
            </Popup>
          </Marker>
        )}

        {/* Original Destination Marker */}
        {shipment && (
          <Marker
            position={[shipment.destLat, shipment.destLng]}
            icon={originalDestIcon}
          >
            <Popup>
              <div className="text-xs leading-snug">
                <p className="font-bold text-[#4A5850]">Tujuan Awal (Terhambat)</p>
                <p className="text-[#141D18]">{shipment.destName}</p>
              </div>
            </Popup>
          </Marker>
        )}

        {/* Subtle Corridor Buyer Context Pins (non-candidates) */}
        {allBuyers
          .filter(
            (b) =>
              !candidateBuyerIds.has(b.id) &&
              (!shipment || b.acceptedCommodities.includes(shipment.commodity))
          )
          .map((buyer) => (
            <Marker
              key={buyer.id}
              position={[buyer.lat, buyer.lng]}
              icon={subtleBuyerIcon}
            >
              <Popup>
                <div className="text-xs leading-snug">
                  <p className="font-semibold text-[#141D18]">{buyer.name}</p>
                  <p className="text-[#4A5850]">{formatBuyerTypeId(buyer.type)}</p>
                  <p className="mt-0.5 font-mono text-[11px] text-[#66756D]">
                    Buka {String(buyer.openHour).padStart(2, "0")}:00–
                    {String(buyer.closeHour).padStart(2, "0")}:00 WIB · Maks{" "}
                    {buyer.maxTonnageKg.toLocaleString("id-ID")} kg
                  </p>
                </div>
              </Popup>
            </Marker>
          ))}

        {/* Top 3 Ranked Candidate Buyer Pins (Interactive) */}
        {proposal?.options.map((opt) => {
          const isSelected = opt.buyerId === selectedOption?.buyerId;
          const pinBg = isSelected
            ? "#0F6E4A"
            : opt.hasBlocker
              ? "#C82829"
              : opt.deterministicFlags.length > 0
                ? "#B45309"
                : "#1E4E79";
          const icon = createPinIcon({
            bg: pinBg,
            border: isSelected ? "#E8F5EF" : "#FFFFFF",
            label: opt.optionLabel,
            size: isSelected ? 34 : 28,
          });

          return (
            <Marker
              key={`opt-${opt.buyerId}`}
              position={[opt.lat, opt.lng]}
              icon={icon}
              eventHandlers={{
                click: () => onSelectBuyer(opt.buyerId),
              }}
            >
              <Popup>
                <div className="min-w-[190px] text-xs leading-snug">
                  <p className="font-bold text-[#141D18]">
                    Opsi {opt.optionLabel} — {opt.buyerName}
                  </p>
                  <p className="text-[#4A5850]">
                    {opt.routeDistanceKm} km · Tiba {opt.arrivalLabelWib}
                  </p>
                  <p className="mt-1 font-mono text-[11px] font-semibold text-[#0F6E4A]">
                    Bersih: {formatIdrCompact(opt.netRecoveryIdr)} (
                    {opt.deltaVsDoNothingIdr >= 0 ? "+" : ""}
                    {formatIdrCompact(opt.deltaVsDoNothingIdr)})
                  </p>
                  {!opt.isOpenOnArrival && (
                    <p className="mt-1 font-medium text-[#B45309]">
                      Dermaga tutup saat tiba (antre {opt.dockWaitHours} jam)
                    </p>
                  )}
                </div>
              </Popup>
            </Marker>
          );
        })}
      </MapContainer>

      {/* Single Deliberate Frosted Telemetry Overlay (Top-Right) */}
      <div className="pointer-events-none absolute right-3 top-3 z-[400] max-w-[260px] rounded-lg border border-white/70 bg-white/90 px-3 py-2 shadow-sm backdrop-blur-md">
        {telemetry ? (
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2 text-[11px] font-semibold text-[var(--ink-secondary)]">
              <span>{telemetry.weather.weatherLabelId}</span>
              <span className="font-mono text-[var(--ink-primary)] tabular-nums">
                {telemetry.weather.temperatureC}°C
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 border-t border-[var(--border-subtle)] pt-1 text-[11px]">
              <span className="text-[var(--ink-muted)]">Suhu Kargo Efektif</span>
              <span className="font-mono font-semibold text-[var(--status-danger)] tabular-nums">
                {telemetry.spoilage.effectiveCargoTempC}°C (
                {telemetry.spoilage.hourlyDecayRatePct}%/j)
              </span>
            </div>
            <div className="flex items-center justify-between gap-3 text-[11px]">
              <span className="text-[var(--ink-muted)]">Kerugian Tunggu</span>
              <span className="font-mono font-semibold text-[var(--status-danger)] tabular-nums">
                {formatIdrCompact(telemetry.spoilage.lossPerHourIdr)}/jam
              </span>
            </div>
          </div>
        ) : (
          <div className="text-[11px] text-[var(--ink-secondary)]">
            <p className="font-semibold text-[var(--ink-primary)]">
              Koridor Jawa Barat → Jabodetabek
            </p>
            <p className="mt-0.5 text-[var(--ink-muted)]">
              {allBuyers.length} pembeli sekunder siap dipindai. Jalankan analisis
              untuk menarik cuaca &amp; rute langsung.
            </p>
          </div>
        )}
      </div>

      {/* Crisp Map Legend (Bottom-Left) */}
      <div className="pointer-events-none absolute bottom-7 left-2.5 z-[400] flex flex-wrap items-center gap-x-2.5 gap-y-1 rounded-md border border-[var(--border-subtle)] bg-white/95 px-2.5 py-1 text-[10px] font-medium text-[var(--ink-secondary)] shadow-xs sm:bottom-3 sm:left-3 sm:text-[11px]">
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-3.5 border-t-2 border-dashed border-[#C82829]" />
          Jalur Terhambat
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="h-0.5 w-3.5 bg-[#0F6E4A]" />
          {runState === "DISPATCHED" ? "Alih Muat Aktif" : "Rencana Alih Muat"}
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="h-2.5 w-2.5 rounded-full bg-[#B45309]" />
          Jebakan Jam Buka
        </span>
      </div>
    </div>
  );
}
