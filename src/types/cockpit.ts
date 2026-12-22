import type { DispatchArtifacts } from "@/lib/agent/dispatch-artifacts";
import type {
  AgentStreamEvent,
  RunProposal,
  RunTelemetry,
} from "@/lib/agent/orchestrator";
import type {
  HitlDecision,
  RunConstraints,
  RunState,
  TriggerType,
} from "@/lib/db-types";
import type { CommodityId } from "@/lib/domain/spoilage";

export interface FarmerLotRecord {
  id: string;
  shipmentId: string;
  farmerName: string;
  village: string;
  weightKg: number;
  sharePct: number;
}

export interface ShipmentRecord {
  id: string;
  sessionId: string;
  scenarioKey: "pantura_cabai" | "bekasi_tomat_qc" | "cipali_tongkol_iot" | string;
  code: string;
  title: string;
  description: string;
  driverName: string;
  driverPhone: string;
  vehiclePlate: string;
  commodity: CommodityId;
  tonnageKg: number;
  originName: string;
  originLat: number;
  originLng: number;
  destName: string;
  destLat: number;
  destLng: number;
  baselineValueIdr: number;
  cargoMode: "ambient" | "iot_coldbox";
  cargoTempC: number;
  defaultTriggerType: TriggerType;
  defaultTriggerLat: number;
  defaultTriggerLng: number;
  defaultTriggerLabel: string;
  defaultDelayHours: number;
  defaultHourWib: number;
  defaultPriorSpoilagePct: number;
  defaultQcPenaltyPct: number;
  status: "IN_TRANSIT" | "DISRUPTED" | "REROUTED";
  farmerCount: number;
  farmerLots: FarmerLotRecord[];
}

export interface SecondaryBuyerRecord {
  id: string;
  name: string;
  type: "pasar_induk" | "pabrik_olahan" | "cold_hub" | "horeca";
  lat: number;
  lng: number;
  openHour: number;
  closeHour: number;
  maxTonnageKg: number;
  acceptedCommodities: CommodityId[];
  priceFactor: number;
  gradeDiscountPct: number;
  storageFeeIdr: number;
  address: string;
  contactName: string;
  contactPhone: string;
  notes: string;
}

export interface AgentTraceRecord {
  id: string;
  runId: string;
  runVersion: number;
  stepOrder: number;
  agentName: string;
  toolName: string;
  source: string;
  inputJson: Record<string, unknown>;
  outputJson: Record<string, unknown>;
  latencyMs: number;
  tokensIn: number;
  tokensOut: number;
  estimatedCostIdr: number;
  createdAt: string;
}

export interface HitlApprovalRecord {
  id: string;
  runId: string;
  runVersion: number;
  idempotencyKey: string;
  decision: HitlDecision;
  selectedBuyerId: string | null;
  managerName: string;
  reasonOrConstraints: string;
  approvedAt: string;
}

export interface CrisisRunRecord {
  id: string;
  sessionId: string;
  shipmentId: string;
  triggerType: TriggerType;
  triggerLat: number;
  triggerLng: number;
  triggerLabel: string;
  delayHours: number;
  currentHourWib: number;
  constraintsJson: RunConstraints;
  telemetryJson: RunTelemetry | null;
  proposalJson: RunProposal | null;
  state: RunState;
  selectedOptionId: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface SessionBootstrapResponse {
  sessionId: string;
  judgeBypass: boolean;
  rateLimitRuns: number;
  shipments: ShipmentRecord[];
  secondaryBuyers: SecondaryBuyerRecord[];
  recentRuns: CrisisRunRecord[];
}

export interface RunAuditResponse {
  run: CrisisRunRecord;
  shipment: ShipmentRecord | null;
  traces: AgentTraceRecord[];
  approvals: HitlApprovalRecord[];
  dispatchArtifacts: DispatchArtifacts | null;
}

export interface LiveAgentStepState {
  agentNumber: 1 | 2 | 3 | 4 | 5;
  agentName: string;
  status: "idle" | "running" | "skipped" | "done";
  descriptionId: string;
  headlineId?: string;
  latencyMs?: number;
  reusedFromVersion?: number;
  tools: Array<{
    toolName: string;
    source: string;
    latencyMs: number;
    summaryId: string;
  }>;
}

export type { AgentStreamEvent, DispatchArtifacts, RunProposal, RunTelemetry };
