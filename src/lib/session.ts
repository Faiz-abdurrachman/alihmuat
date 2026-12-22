import crypto from "node:crypto";
import { eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { ensureDbReady, type AppDb } from "@/db";
import { ipRateLimits, sandboxSessions } from "@/db/schema";
import { provisionSandboxSession } from "@/db/seed";

export const SESSION_COOKIE_NAME = "alihmuat_session";
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PUBLIC_MAX_RUNS_PER_IP_HOUR = 12;

function timingSafeEquals(candidate: string | undefined, expected: string): boolean {
  if (!candidate) return false;
  const a = crypto.createHash("sha256").update(candidate).digest();
  const b = crypto.createHash("sha256").update(expected).digest();
  return crypto.timingSafeEqual(a, b);
}

export function isJudgeDemoKeyValid(request: NextRequest): boolean {
  const configured =
    process.env.ALIHMUAT_DEMO_KEY?.trim() || "techleague-ipb-2026";
  const fromQuery = request.nextUrl.searchParams.get("demo_key")?.trim();
  const fromHeader = request.headers.get("x-demo-key")?.trim();
  return (
    timingSafeEquals(fromQuery, configured) ||
    timingSafeEquals(fromHeader, configured)
  );
}

export function extractClientIp(request: NextRequest): string {
  const forwarded = request.headers.get("x-forwarded-for");
  if (forwarded) {
    const first = forwarded.split(",")[0]?.trim();
    if (first) return first;
  }
  const realIp = request.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "127.0.0.1";
}

export function buildHourlyIpBucketKey(ip: string, now = new Date()): string {
  const hourStamp = now.toISOString().slice(0, 13);
  const hash = crypto
    .createHash("sha256")
    .update(`alihmuat-ip-v1:${ip}`)
    .digest("hex")
    .slice(0, 24);
  return `${hourStamp}:${hash}`;
}

export async function resolveOrCreateSandboxSession(request: NextRequest): Promise<{
  db: AppDb;
  sessionId: string;
  isNewSession: boolean;
  rateLimitRuns: number;
  judgeBypass: boolean;
  clientIp: string;
}> {
  const { db } = await ensureDbReady();
  const judgeBypass = isJudgeDemoKeyValid(request);
  const clientIp = extractClientIp(request);

  // Read sandbox session strictly from httpOnly cookie to prevent cross-session header spoofing
  const rawCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value ?? "";

  if (UUID_PATTERN.test(rawCookie)) {
    const [existing] = await db
      .select()
      .from(sandboxSessions)
      .where(eq(sandboxSessions.id, rawCookie));

    if (existing && existing.expiresAt.getTime() > Date.now()) {
      return {
        db,
        sessionId: existing.id,
        isNewSession: false,
        rateLimitRuns: existing.rateLimitRuns,
        judgeBypass,
        clientIp,
      };
    }
  }

  const provisioned = await provisionSandboxSession(db);
  return {
    db,
    sessionId: provisioned.sessionId,
    isNewSession: true,
    rateLimitRuns: 0,
    judgeBypass,
    clientIp,
  };
}

/**
 * Enforces a PostgreSQL-backed hourly hashed-IP quota across both /api/runs and
 * /api/runs/[id]/replan so cookie clearing or sandbox reset cannot bypass public cost caps.
 */
export async function checkAndIncrementIpQuota(
  db: AppDb,
  params: {
    clientIp: string;
    sessionId: string;
    judgeBypass: boolean;
    maxPerHour?: number;
  }
): Promise<{ allowed: boolean; remaining: number; limit: number }> {
  const limit = params.maxPerHour ?? PUBLIC_MAX_RUNS_PER_IP_HOUR;
  if (params.judgeBypass) {
    return { allowed: true, remaining: 999, limit };
  }

  const bucketKey = buildHourlyIpBucketKey(params.clientIp);

  const [bucket] = await db
    .insert(ipRateLimits)
    .values({
      bucketKey,
      requestCount: 1,
      updatedAt: new Date(),
    })
    .onConflictDoUpdate({
      target: ipRateLimits.bucketKey,
      set: {
        requestCount: sql`${ipRateLimits.requestCount} + 1`,
        updatedAt: new Date(),
      },
    })
    .returning();

  const count = bucket?.requestCount ?? 1;
  if (count > limit) {
    return { allowed: false, remaining: 0, limit };
  }

  await db
    .update(sandboxSessions)
    .set({ rateLimitRuns: sql`${sandboxSessions.rateLimitRuns} + 1` })
    .where(eq(sandboxSessions.id, params.sessionId));

  return {
    allowed: true,
    remaining: Math.max(0, limit - count),
    limit,
  };
}

export function buildSessionCookieHeader(sessionId: string): string {
  const isProd = process.env.NODE_ENV === "production";
  const parts = [
    `${SESSION_COOKIE_NAME}=${sessionId}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${72 * 3600}`,
  ];
  if (isProd) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
