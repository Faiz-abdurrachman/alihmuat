import {
  bigint,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { CommodityId } from "@/lib/domain/spoilage";

export type TriggerType = "flood_traffic" | "qc_rejection" | "coldbox_failure";
export type RunState =
  | "DETECTED"
  | "ANALYZING"
  | "AWAITING_HUMAN_APPROVAL"
  | "REPLANNING"
  | "DISPATCHED";
export type HitlDecision = "APPROVE" | "REJECT_REPLAN";

export interface RunConstraints {
  excludeBuyerIds: string[];
  maxExtraFuelIdr?: number | null;
  requireImmediateUnload?: boolean;
  operatorNote?: string;
}

export const sandboxSessions = pgTable("sandbox_sessions", {
  id: uuid("id").primaryKey(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  rateLimitRuns: integer("rate_limit_runs").default(0).notNull(),
});

export const shipments = pgTable("shipments", {
  id: text("id").primaryKey(),
  sessionId: uuid("session_id")
    .notNull()
    .references(() => sandboxSessions.id, { onDelete: "cascade" }),
  scenarioKey: text("scenario_key").notNull(),
  code: text("code").notNull(),
  title: text("title").notNull(),
  description: text("description").notNull(),
  driverName: text("driver_name").notNull(),
  driverPhone: text("driver_phone").notNull(),
  vehiclePlate: text("vehicle_plate").notNull(),
  commodity: text("commodity").$type<CommodityId>().notNull(),
  tonnageKg: integer("tonnage_kg").notNull(),
  originName: text("origin_name").notNull(),
  originLat: doublePrecision("origin_lat").notNull(),
  originLng: doublePrecision("origin_lng").notNull(),
  destName: text("dest_name").notNull(),
  destLat: doublePrecision("dest_lat").notNull(),
  destLng: doublePrecision("dest_lng").notNull(),
  baselineValueIdr: bigint("baseline_value_idr", { mode: "number" }).notNull(),
  cargoMode: text("cargo_mode").$type<"ambient" | "iot_coldbox">().notNull(),
  cargoTempC: doublePrecision("cargo_temp_c").notNull(),
  defaultTriggerType: text("default_trigger_type").$type<TriggerType>().notNull(),
  defaultTriggerLat: doublePrecision("default_trigger_lat").notNull(),
  defaultTriggerLng: doublePrecision("default_trigger_lng").notNull(),
  defaultTriggerLabel: text("default_trigger_label").notNull(),
  defaultDelayHours: doublePrecision("default_delay_hours").notNull(),
  defaultHourWib: doublePrecision("default_hour_wib").notNull(),
  defaultPriorSpoilagePct: doublePrecision("default_prior_spoilage_pct").notNull(),
  defaultQcPenaltyPct: doublePrecision("default_qc_penalty_pct").default(0).notNull(),
  status: text("status")
    .$type<"IN_TRANSIT" | "DISRUPTED" | "REROUTED">()
    .default("IN_TRANSIT")
    .notNull(),
});

export const farmerLots = pgTable("farmer_lots", {
  id: text("id").primaryKey(),
  shipmentId: text("shipment_id")
    .notNull()
    .references(() => shipments.id, { onDelete: "cascade" }),
  farmerName: text("farmer_name").notNull(),
  village: text("village").notNull(),
  weightKg: integer("weight_kg").notNull(),
  sharePct: doublePrecision("share_pct").notNull(),
});

export const secondaryBuyers = pgTable("secondary_buyers", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type")
    .$type<"pasar_induk" | "pabrik_olahan" | "cold_hub" | "horeca">()
    .notNull(),
  lat: doublePrecision("lat").notNull(),
  lng: doublePrecision("lng").notNull(),
  openHour: integer("open_hour").notNull(),
  closeHour: integer("close_hour").notNull(),
  maxTonnageKg: integer("max_tonnage_kg").notNull(),
  acceptedCommodities: jsonb("accepted_commodities").$type<CommodityId[]>().notNull(),
  priceFactor: doublePrecision("price_factor").notNull(),
  gradeDiscountPct: doublePrecision("grade_discount_pct").default(0).notNull(),
  storageFeeIdr: integer("storage_fee_idr").default(0).notNull(),
  address: text("address").notNull(),
  contactName: text("contact_name").notNull(),
  contactPhone: text("contact_phone").notNull(),
  notes: text("notes").default("").notNull(),
});

export const crisisRuns = pgTable("crisis_runs", {
  id: uuid("id").primaryKey(),
  sessionId: uuid("session_id")
    .notNull()
    .references(() => sandboxSessions.id, { onDelete: "cascade" }),
  shipmentId: text("shipment_id")
    .notNull()
    .references(() => shipments.id, { onDelete: "cascade" }),
  triggerType: text("trigger_type").$type<TriggerType>().notNull(),
  triggerLat: doublePrecision("trigger_lat").notNull(),
  triggerLng: doublePrecision("trigger_lng").notNull(),
  triggerLabel: text("trigger_label").notNull(),
  delayHours: doublePrecision("delay_hours").notNull(),
  currentHourWib: doublePrecision("current_hour_wib").notNull(),
  constraintsJson: jsonb("constraints_json").$type<RunConstraints>().notNull(),
  telemetryJson: jsonb("telemetry_json").$type<Record<string, unknown> | null>(),
  proposalJson: jsonb("proposal_json").$type<Record<string, unknown> | null>(),
  state: text("state").$type<RunState>().notNull(),
  selectedOptionId: text("selected_option_id"),
  version: integer("version").default(1).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const agentTraces = pgTable("agent_traces", {
  id: uuid("id").primaryKey(),
  runId: uuid("run_id")
    .notNull()
    .references(() => crisisRuns.id, { onDelete: "cascade" }),
  runVersion: integer("run_version").default(1).notNull(),
  stepOrder: integer("step_order").notNull(),
  agentName: text("agent_name").notNull(),
  toolName: text("tool_name").notNull(),
  source: text("source").notNull(),
  inputJson: jsonb("input_json").$type<Record<string, unknown>>().notNull(),
  outputJson: jsonb("output_json").$type<Record<string, unknown>>().notNull(),
  latencyMs: integer("latency_ms").notNull(),
  tokensIn: integer("tokens_in").default(0).notNull(),
  tokensOut: integer("tokens_out").default(0).notNull(),
  estimatedCostIdr: doublePrecision("estimated_cost_idr").default(0).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const hitlApprovals = pgTable("hitl_approvals", {
  id: uuid("id").primaryKey(),
  runId: uuid("run_id")
    .notNull()
    .references(() => crisisRuns.id, { onDelete: "cascade" }),
  runVersion: integer("run_version").default(1).notNull(),
  idempotencyKey: text("idempotency_key").notNull().unique(),
  decision: text("decision").$type<HitlDecision>().notNull(),
  selectedBuyerId: text("selected_buyer_id"),
  managerName: text("manager_name").notNull(),
  reasonOrConstraints: text("reason_or_constraints").notNull(),
  approvedAt: timestamp("approved_at", { withTimezone: true }).defaultNow().notNull(),
});

export const ipRateLimits = pgTable("ip_rate_limits", {
  bucketKey: text("bucket_key").primaryKey(),
  requestCount: integer("request_count").default(0).notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
});

export const schema = {
  sandboxSessions,
  shipments,
  farmerLots,
  secondaryBuyers,
  crisisRuns,
  agentTraces,
  hitlApprovals,
  ipRateLimits,
};
