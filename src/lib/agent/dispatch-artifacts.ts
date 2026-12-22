import type { FarmerSplitSummary } from "@/lib/domain/economics";
import type { RankedBuyerOption } from "./tools";

export interface DispatchArtifactsInput {
  shipmentCode: string;
  commodityName: string;
  tonnageKg: number;
  driverName: string;
  driverPhone: string;
  vehiclePlate: string;
  originName: string;
  originalDestName: string;
  triggerLabel: string;
  selectedOption: RankedBuyerOption;
  farmerSplit: FarmerSplitSummary;
  approvalId: string;
  managerName: string;
  approvedAtIso: string;
  runVersion: number;
  driverDispatchNote?: string;
}

export interface DispatchArtifacts {
  revisedDocumentCode: string;
  googleMapsUrl: string;
  whatsappDeepLink: string;
  whatsappMessageText: string;
  suratJalanRevisi: {
    revisedCode: string;
    originalCode: string;
    issuedAtIso: string;
    approvalId: string;
    approvedBy: string;
    vehiclePlate: string;
    driverName: string;
    commodityName: string;
    tonnageKg: number;
    estimatedSellableKg: number;
    originName: string;
    originalDestination: string;
    revisedDestination: string;
    revisedAddress: string;
    buyerContactName: string;
    buyerContactPhone: string;
    disruptionReason: string;
    etaWib: string;
    estimatedNetRecoveryIdr: number;
    estimatedSavedVsWaitIdr: number;
  };
  farmerSplitSlip: FarmerSplitSummary;
}

function formatIdr(amount: number): string {
  return `Rp ${Math.round(amount).toLocaleString("id-ID")}`;
}

export function buildDispatchArtifacts(
  input: DispatchArtifactsInput
): DispatchArtifacts {
  const revisedDocumentCode = `${input.shipmentCode}-REV${input.runVersion}`;
  const googleMapsUrl = `https://www.google.com/maps/dir/?api=1&destination=${input.selectedOption.lat},${input.selectedOption.lng}`;

  const whatsappMessageText = [
    `*[ALIHMUAT — INSTRUKSI ALIH MUATAN RESMI]*`,
    `Kode Surat Jalan Revisi: *${revisedDocumentCode}*`,
    `Armada / Sopir: ${input.vehiclePlate} — Pak ${input.driverName}`,
    `Komoditas: ${input.commodityName} (${input.tonnageKg.toLocaleString("id-ID")} kg)`,
    ``,
    `Status Gangguan: ${input.triggerLabel}`,
    `Tujuan Baru: *${input.selectedOption.buyerName}*`,
    `Alamat: ${input.selectedOption.address}`,
    `PIC Penerima: ${input.selectedOption.contactName} (+${input.selectedOption.contactPhone})`,
    `Estimasi Tiba: ${input.selectedOption.arrivalLabelWib} (${input.selectedOption.routeDistanceKm} km)`,
    input.driverDispatchNote ? `Catatan Ops: ${input.driverDispatchNote}` : "",
    ``,
    `Navigasi Langsung Google Maps:`,
    googleMapsUrl,
    ``,
    `Disetujui oleh: ${input.managerName} (Approval ID: ${input.approvalId.slice(0, 8).toUpperCase()})`,
    `Estimasi Penyelamatan Petani: ${formatIdr(input.farmerSplit.totalSavedIdr)}`,
  ]
    .filter((line) => line !== undefined)
    .join("\n")
    .replace(/\n{3,}/g, "\n\n");

  const cleanPhone = input.driverPhone.replace(/[^0-9]/g, "");
  const whatsappDeepLink = `https://wa.me/${cleanPhone}?text=${encodeURIComponent(
    whatsappMessageText
  )}`;

  return {
    revisedDocumentCode,
    googleMapsUrl,
    whatsappDeepLink,
    whatsappMessageText,
    suratJalanRevisi: {
      revisedCode: revisedDocumentCode,
      originalCode: input.shipmentCode,
      issuedAtIso: input.approvedAtIso,
      approvalId: input.approvalId,
      approvedBy: input.managerName,
      vehiclePlate: input.vehiclePlate,
      driverName: input.driverName,
      commodityName: input.commodityName,
      tonnageKg: input.tonnageKg,
      estimatedSellableKg: input.selectedOption.sellableWeightKg,
      originName: input.originName,
      originalDestination: input.originalDestName,
      revisedDestination: input.selectedOption.buyerName,
      revisedAddress: input.selectedOption.address,
      buyerContactName: input.selectedOption.contactName,
      buyerContactPhone: input.selectedOption.contactPhone,
      disruptionReason: input.triggerLabel,
      etaWib: input.selectedOption.arrivalLabelWib,
      estimatedNetRecoveryIdr: input.selectedOption.netRecoveryIdr,
      estimatedSavedVsWaitIdr: input.selectedOption.deltaVsDoNothingIdr,
    },
    farmerSplitSlip: input.farmerSplit,
  };
}
