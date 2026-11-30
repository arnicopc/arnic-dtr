import { and, eq, gte, ne, sql } from "drizzle-orm";
import type { DbOrTx } from "./db";
import { attendanceEvents, attendanceEvidence, devices } from "./db/schema";
import { sha256 } from "./crypto";

export const DEVICE_COOKIE = "dtr_device";

export type ResolvedDevice = {
  deviceId: string;
  tokenHash: string;
  isNewForUser: boolean;
};

export async function resolveDevice(
  db: DbOrTx,
  userId: string,
  deviceToken: string | null,
  userAgent: string | null,
  now: Date,
): Promise<ResolvedDevice | null> {
  if (!deviceToken) return null;
  const tokenHash = sha256(deviceToken);
  // One atomic upsert: it locks the row, so the stale-device prune can never delete it mid-scan.
  const [row] = await db
    .insert(devices)
    .values({ userId, deviceTokenHash: tokenHash, userAgent, firstSeen: now, lastSeen: now })
    .onConflictDoUpdate({
      target: [devices.userId, devices.deviceTokenHash],
      set: { lastSeen: now, userAgent },
    })
    .returning({ id: devices.id, inserted: sql<boolean>`(xmax = 0)` });
  return { deviceId: row.id, tokenHash, isNewForUser: row.inserted };
}

/** Deletes device records not seen within the retention period and no longer referenced by any evidence. */
export async function pruneStaleDevices(db: DbOrTx, cutoff: Date): Promise<number> {
  const result = await db.execute<{ id: string }>(sql`
    delete from devices d
    where d.last_seen < ${cutoff}
      and not exists (select 1 from attendance_evidence e where e.device_id = d.id)
      and not exists (select 1 from scan_attempts a where a.device_id = d.id)
    returning d.id
  `);
  return result.rows.length;
}

/** True when the same physical device (cookie) recorded attendance for a different account since `since`. */
export async function deviceUsedByOtherAccount(
  db: DbOrTx,
  tokenHash: string,
  userId: string,
  since: Date,
): Promise<boolean> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(attendanceEvidence)
    .innerJoin(devices, eq(devices.id, attendanceEvidence.deviceId))
    .innerJoin(attendanceEvents, eq(attendanceEvents.id, attendanceEvidence.eventId))
    .where(
      and(eq(devices.deviceTokenHash, tokenHash), ne(devices.userId, userId), gte(attendanceEvents.recordedAt, since)),
    );
  return row.n > 0;
}
