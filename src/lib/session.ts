import { eq, sql } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { ensureDbReady, type AppDb } from "@/db";
import { sandboxSessions } from "@/db/schema";
import { provisionSandboxSession } from "@/db/seed";

export const SESSION_COOKIE_NAME = "alihmuat_session";
const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const PUBLIC_MAX_RUNS_PER_SESSION = 15;

export function isJudgeDemoKeyValid(request: NextRequest): boolean {
  const configured =
    process.env.ALIHMUAT_DEMO_KEY?.trim() || "techleague-ipb-2026";
  const fromQuery = request.nextUrl.searchParams.get("demo_key")?.trim();
  const fromHeader = request.headers.get("x-demo-key")?.trim();
  return fromQuery === configured || fromHeader === configured;
}

export async function resolveOrCreateSandboxSession(request: NextRequest): Promise<{
  db: AppDb;
  sessionId: string;
  isNewSession: boolean;
  rateLimitRuns: number;
  judgeBypass: boolean;
}> {
  const { db } = await ensureDbReady();
  const judgeBypass = isJudgeDemoKeyValid(request);

  const rawCookie =
    request.cookies.get(SESSION_COOKIE_NAME)?.value ??
    request.headers.get("x-sandbox-session") ??
    "";

  if (UUID_V4_PATTERN.test(rawCookie)) {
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
  };
}

export async function checkAndIncrementRunQuota(
  db: AppDb,
  sessionId: string,
  judgeBypass: boolean
): Promise<{ allowed: boolean; remaining: number }> {
  if (judgeBypass) {
    return { allowed: true, remaining: 999 };
  }

  const [session] = await db
    .select()
    .from(sandboxSessions)
    .where(eq(sandboxSessions.id, sessionId));

  const currentRuns = session?.rateLimitRuns ?? 0;
  if (currentRuns >= PUBLIC_MAX_RUNS_PER_SESSION) {
    return { allowed: false, remaining: 0 };
  }

  await db
    .update(sandboxSessions)
    .set({ rateLimitRuns: sql`${sandboxSessions.rateLimitRuns} + 1` })
    .where(eq(sandboxSessions.id, sessionId));

  return {
    allowed: true,
    remaining: Math.max(0, PUBLIC_MAX_RUNS_PER_SESSION - (currentRuns + 1)),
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
