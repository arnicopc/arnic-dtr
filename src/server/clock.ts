import { sql } from "drizzle-orm";
import type { DbOrTx } from "./db";

/**
 * Official time comes from the database, never from the client or the app host.
 * Inside a transaction this is the transaction start time, which keeps every row
 * written by one action on the same timestamp.
 */
export async function dbNow(db: DbOrTx): Promise<Date> {
  const result = await db.execute<{ now: Date | string }>(sql`select now() as now`);
  const value = result.rows[0].now;
  return value instanceof Date ? value : new Date(value);
}

export const addSeconds = (d: Date, s: number) => new Date(d.getTime() + s * 1000);
export const addMinutes = (d: Date, m: number) => addSeconds(d, m * 60);
export const addHours = (d: Date, h: number) => addSeconds(d, h * 3600);
export const secondsBetween = (a: Date, b: Date) => (b.getTime() - a.getTime()) / 1000;
