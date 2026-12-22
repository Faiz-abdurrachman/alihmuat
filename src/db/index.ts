import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import { drizzle as drizzlePostgres, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { schema, secondaryBuyers } from "./schema";
import { SEED_SECONDARY_BUYERS } from "./seed-data";

export type AppDb =
  | PgliteDatabase<typeof schema>
  | PostgresJsDatabase<typeof schema>;

export type DbDriverKind = "postgres" | "pglite";

const BOOTSTRAP_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS sandbox_sessions (
    id UUID PRIMARY KEY,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ NOT NULL,
    rate_limit_runs INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS shipments (
    id TEXT PRIMARY KEY,
    session_id UUID NOT NULL REFERENCES sandbox_sessions(id) ON DELETE CASCADE,
    scenario_key TEXT NOT NULL,
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    description TEXT NOT NULL,
    driver_name TEXT NOT NULL,
    driver_phone TEXT NOT NULL,
    vehicle_plate TEXT NOT NULL,
    commodity TEXT NOT NULL,
    tonnage_kg INTEGER NOT NULL,
    origin_name TEXT NOT NULL,
    origin_lat DOUBLE PRECISION NOT NULL,
    origin_lng DOUBLE PRECISION NOT NULL,
    dest_name TEXT NOT NULL,
    dest_lat DOUBLE PRECISION NOT NULL,
    dest_lng DOUBLE PRECISION NOT NULL,
    baseline_value_idr BIGINT NOT NULL,
    cargo_mode TEXT NOT NULL,
    cargo_temp_c DOUBLE PRECISION NOT NULL,
    default_trigger_type TEXT NOT NULL,
    default_trigger_lat DOUBLE PRECISION NOT NULL,
    default_trigger_lng DOUBLE PRECISION NOT NULL,
    default_trigger_label TEXT NOT NULL,
    default_delay_hours DOUBLE PRECISION NOT NULL,
    default_hour_wib DOUBLE PRECISION NOT NULL,
    default_prior_spoilage_pct DOUBLE PRECISION NOT NULL,
    default_qc_penalty_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'IN_TRANSIT'
  )`,
  `CREATE TABLE IF NOT EXISTS farmer_lots (
    id TEXT PRIMARY KEY,
    shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
    farmer_name TEXT NOT NULL,
    village TEXT NOT NULL,
    weight_kg INTEGER NOT NULL,
    share_pct DOUBLE PRECISION NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS secondary_buyers (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    type TEXT NOT NULL,
    lat DOUBLE PRECISION NOT NULL,
    lng DOUBLE PRECISION NOT NULL,
    open_hour INTEGER NOT NULL,
    close_hour INTEGER NOT NULL,
    max_tonnage_kg INTEGER NOT NULL,
    accepted_commodities JSONB NOT NULL,
    price_factor DOUBLE PRECISION NOT NULL,
    grade_discount_pct DOUBLE PRECISION NOT NULL DEFAULT 0,
    storage_fee_idr INTEGER NOT NULL DEFAULT 0,
    address TEXT NOT NULL,
    contact_name TEXT NOT NULL,
    contact_phone TEXT NOT NULL,
    notes TEXT NOT NULL DEFAULT ''
  )`,
  `CREATE TABLE IF NOT EXISTS crisis_runs (
    id UUID PRIMARY KEY,
    session_id UUID NOT NULL REFERENCES sandbox_sessions(id) ON DELETE CASCADE,
    shipment_id TEXT NOT NULL REFERENCES shipments(id) ON DELETE CASCADE,
    trigger_type TEXT NOT NULL,
    trigger_lat DOUBLE PRECISION NOT NULL,
    trigger_lng DOUBLE PRECISION NOT NULL,
    trigger_label TEXT NOT NULL,
    delay_hours DOUBLE PRECISION NOT NULL,
    current_hour_wib DOUBLE PRECISION NOT NULL,
    constraints_json JSONB NOT NULL,
    telemetry_json JSONB,
    proposal_json JSONB,
    state TEXT NOT NULL,
    selected_option_id TEXT,
    version INTEGER NOT NULL DEFAULT 1,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS agent_traces (
    id UUID PRIMARY KEY,
    run_id UUID NOT NULL REFERENCES crisis_runs(id) ON DELETE CASCADE,
    run_version INTEGER NOT NULL DEFAULT 1,
    step_order INTEGER NOT NULL,
    agent_name TEXT NOT NULL,
    tool_name TEXT NOT NULL,
    source TEXT NOT NULL,
    input_json JSONB NOT NULL,
    output_json JSONB NOT NULL,
    latency_ms INTEGER NOT NULL,
    tokens_in INTEGER NOT NULL DEFAULT 0,
    tokens_out INTEGER NOT NULL DEFAULT 0,
    estimated_cost_idr DOUBLE PRECISION NOT NULL DEFAULT 0,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS hitl_approvals (
    id UUID PRIMARY KEY,
    run_id UUID NOT NULL REFERENCES crisis_runs(id) ON DELETE CASCADE,
    run_version INTEGER NOT NULL DEFAULT 1,
    idempotency_key TEXT NOT NULL UNIQUE,
    decision TEXT NOT NULL,
    selected_buyer_id TEXT,
    manager_name TEXT NOT NULL,
    reason_or_constraints TEXT NOT NULL,
    approved_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE TABLE IF NOT EXISTS ip_rate_limits (
    bucket_key TEXT PRIMARY KEY,
    request_count INTEGER NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shipments_session ON shipments(session_id)`,
  `CREATE INDEX IF NOT EXISTS idx_farmer_lots_shipment ON farmer_lots(shipment_id)`,
  `CREATE INDEX IF NOT EXISTS idx_crisis_runs_session ON crisis_runs(session_id)`,
  `CREATE INDEX IF NOT EXISTS idx_agent_traces_run ON agent_traces(run_id, run_version, step_order)`,
  `CREATE INDEX IF NOT EXISTS idx_hitl_approvals_run ON hitl_approvals(run_id)`,
];

interface DbContainer {
  db: AppDb;
  driver: DbDriverKind;
  pglite?: PGlite;
  sqlClient?: postgres.Sql;
  bootstrapped: boolean;
}

const globalForDb = globalThis as unknown as {
  __alihmuatDb?: DbContainer;
  __alihmuatBootstrapPromise?: Promise<void>;
};

function createDbContainer(): DbContainer {
  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (
    databaseUrl &&
    (databaseUrl.startsWith("postgres://") || databaseUrl.startsWith("postgresql://"))
  ) {
    // Keep serverless connection pool lean for Neon/Supabase free-tier concurrency
    const sqlClient = postgres(databaseUrl, {
      max: 3,
      idle_timeout: 20,
      connect_timeout: 10,
      prepare: false,
    });
    const db = drizzlePostgres(sqlClient, { schema });
    return { db, driver: "postgres", sqlClient, bootstrapped: false };
  }

  const isTestEnv =
    process.env.VITEST === "true" ||
    process.env.NODE_ENV === "test" ||
    process.env.ALIHMUAT_PGLITE_MEMORY === "1";

  let pglite: PGlite;
  if (isTestEnv) {
    pglite = new PGlite();
  } else {
    const dataDir = path.join(process.cwd(), ".data", "pglite");
    fs.mkdirSync(dataDir, { recursive: true });
    pglite = new PGlite(dataDir);
  }

  const db = drizzlePglite(pglite, { schema });
  return { db, driver: "pglite", pglite, bootstrapped: false };
}

function getContainer(): DbContainer {
  if (!globalForDb.__alihmuatDb) {
    globalForDb.__alihmuatDb = createDbContainer();
  }
  return globalForDb.__alihmuatDb;
}

export async function ensureDbReady(): Promise<{ db: AppDb; driver: DbDriverKind }> {
  const container = getContainer();
  if (container.bootstrapped) {
    return { db: container.db, driver: container.driver };
  }

  if (!globalForDb.__alihmuatBootstrapPromise) {
    globalForDb.__alihmuatBootstrapPromise = (async () => {
      if (container.driver === "pglite" && container.pglite) {
        await container.pglite.exec(BOOTSTRAP_STATEMENTS.join(";\n"));
      } else if (container.driver === "postgres" && container.sqlClient) {
        for (const stmt of BOOTSTRAP_STATEMENTS) {
          await container.sqlClient.unsafe(stmt);
        }
      }

      // Idempotent upsert of 14 West Java-Jabodetabek secondary corridor buyers
      for (const buyer of SEED_SECONDARY_BUYERS) {
        await container.db
          .insert(secondaryBuyers)
          .values({
            id: buyer.id,
            name: buyer.name,
            type: buyer.type,
            lat: buyer.lat,
            lng: buyer.lng,
            openHour: buyer.openHour,
            closeHour: buyer.closeHour,
            maxTonnageKg: buyer.maxTonnageKg,
            acceptedCommodities: buyer.acceptedCommodities,
            priceFactor: buyer.priceFactor,
            gradeDiscountPct: buyer.gradeDiscountPct,
            storageFeeIdr: buyer.storageFeeIdr,
            address: buyer.address,
            contactName: buyer.contactName,
            contactPhone: buyer.contactPhone,
            notes: buyer.notes ?? "",
          })
          .onConflictDoUpdate({
            target: secondaryBuyers.id,
            set: {
              name: buyer.name,
              type: buyer.type,
              lat: buyer.lat,
              lng: buyer.lng,
              openHour: buyer.openHour,
              closeHour: buyer.closeHour,
              maxTonnageKg: buyer.maxTonnageKg,
              acceptedCommodities: buyer.acceptedCommodities,
              priceFactor: buyer.priceFactor,
              gradeDiscountPct: buyer.gradeDiscountPct,
              storageFeeIdr: buyer.storageFeeIdr,
              address: buyer.address,
              contactName: buyer.contactName,
              contactPhone: buyer.contactPhone,
              notes: buyer.notes ?? "",
            },
          });
      }

      container.bootstrapped = true;
    })().catch((err) => {
      globalForDb.__alihmuatBootstrapPromise = undefined;
      throw err;
    });
  }

  await globalForDb.__alihmuatBootstrapPromise;
  return { db: container.db, driver: container.driver };
}

export async function closeDbForTests(): Promise<void> {
  const container = globalForDb.__alihmuatDb;
  if (!container) return;
  if (container.pglite) {
    await container.pglite.close();
  }
  if (container.sqlClient) {
    await container.sqlClient.end();
  }
  globalForDb.__alihmuatDb = undefined;
  globalForDb.__alihmuatBootstrapPromise = undefined;
}
