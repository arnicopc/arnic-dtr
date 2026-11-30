import { and, eq, gte, lt, sql } from "drizzle-orm";
import type { DbOrTx } from "./db";
import { rateLimits } from "./db/schema";

export type RateLimitResult = {
  allowed: boolean;
  count: number;
  retryAfterS: number;
};

function windowStart(now: Date, windowS: number): Date {
  const ms = windowS * 1000;
  return new Date(Math.floor(now.getTime() / ms) * ms);
}

/** Fixed-window counter stored in Postgres. Counts the hit and reports whether it is within the limit. */
export async function hitRateLimit(
  db: DbOrTx,
  key: string,
  limit: number,
  windowS: number,
  now: Date,
): Promise<RateLimitResult> {
  const start = windowStart(now, windowS);
  const [row] = await db
    .insert(rateLimits)
    .values({ key, windowStart: start, count: 1 })
    .onConflictDoUpdate({
      target: [rateLimits.key, rateLimits.windowStart],
      set: { count: sql`${rateLimits.count} + 1` },
    })
    .returning({ count: rateLimits.count });
  const retryAfterS = Math.ceil((start.getTime() + windowS * 1000 - now.getTime()) / 1000);
  return { allowed: row.count <= limit, count: row.count, retryAfterS };
}

/** Sum of hits for a key over a sliding period made of fixed sub-windows. */
export async function countRecent(db: DbOrTx, key: string, sinceS: number, now: Date): Promise<number> {
  const since = new Date(now.getTime() - sinceS * 1000);
  const [row] = await db
    .select({ total: sql<number>`coalesce(sum(${rateLimits.count}), 0)::int` })
    .from(rateLimits)
    .where(and(eq(rateLimits.key, key), gte(rateLimits.windowStart, since)));
  return row.total;
}

export async function clearKey(db: DbOrTx, key: string): Promise<void> {
  await db.delete(rateLimits).where(eq(rateLimits.key, key));
}

export async function pruneRateLimits(db: DbOrTx, olderThan: Date): Promise<void> {
  await db.delete(rateLimits).where(lt(rateLimits.windowStart, olderThan));
}
