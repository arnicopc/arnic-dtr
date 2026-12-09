import { and, eq, gte, isNotNull, isNull, lt, ne, sql } from "drizzle-orm";
import type { DbOrTx } from "./db";
import { attendanceEvents, attendanceEvidence, deviceChangeRequests, deviceRegistrations, devices } from "./db/schema";
import { sha256 } from "./crypto";
import { audit, type AuditActor } from "./audit";

export const DEVICE_COOKIE = "dtr_device";
export const DEVICE_COOKIE_MAX_AGE_S = 60 * 60 * 24 * 400;

/** A device cookie value the app issued (random, at least 32 characters). */
export const isDeviceToken = (value: string | null | undefined): value is string => !!value && value.length >= 32;

/** Whether the device cookie should carry the Secure attribute. */
export const deviceCookieSecure = () => (process.env.APP_URL ?? "").startsWith("https://");

/** The pairing cookie of a store device's browser (D-41). */
export const STORE_COOKIE = "dtr_store";

/** The Set-Cookie header value for a store device's pairing cookie. */
export function storeCookieHeader(token: string): string {
  const secure = deviceCookieSecure() ? "; Secure" : "";
  return `${STORE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_COOKIE_MAX_AGE_S}${secure}`;
}

/** The Set-Cookie header value for the long-lived, httpOnly device cookie. */
export function deviceCookieHeader(token: string): string {
  const secure = deviceCookieSecure() ? "; Secure" : "";
  return `${DEVICE_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DEVICE_COOKIE_MAX_AGE_S}${secure}`;
}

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

/**
 * Deletes device records not seen within the retention period and no longer referenced by any evidence.
 * A phone that is someone's registered phone is always kept (BR-63).
 */
export async function pruneStaleDevices(db: DbOrTx, cutoff: Date): Promise<number> {
  const result = await db.execute<{ id: string }>(sql`
    delete from devices d
    where d.last_seen < ${cutoff}
      and not exists (select 1 from attendance_evidence e where e.device_id = d.id)
      and not exists (select 1 from scan_attempts a where a.device_id = d.id)
      and not exists (
        select 1 from device_registrations r
        where r.device_token_hash = d.device_token_hash and r.user_id = d.user_id and r.ended_at is null
      )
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

// ---------------------------------------------------------------------------
// Registered phones (D-40, BR-63)
// ---------------------------------------------------------------------------

export type RegistrationStatus = "registered" | "auto_registered" | "unknown" | "other_employee";

export async function activeRegistrationOf(db: DbOrTx, userId: string) {
  const [row] = await db
    .select()
    .from(deviceRegistrations)
    .where(and(eq(deviceRegistrations.userId, userId), isNull(deviceRegistrations.endedAt)));
  return row ?? null;
}

export async function activeRegistrationOfPhone(db: DbOrTx, tokenHash: string) {
  const [row] = await db
    .select()
    .from(deviceRegistrations)
    .where(and(eq(deviceRegistrations.deviceTokenHash, tokenHash), isNull(deviceRegistrations.endedAt)));
  return row ?? null;
}

/** Read-only: how the phone with this token hash relates to the employee's registration. */
export async function registrationStatus(
  db: DbOrTx,
  userId: string,
  tokenHash: string,
): Promise<Exclude<RegistrationStatus, "auto_registered"> | "none"> {
  const mine = await activeRegistrationOf(db, userId);
  if (mine?.deviceTokenHash === tokenHash) return "registered";
  const owner = await activeRegistrationOfPhone(db, tokenHash);
  if (owner && owner.userId !== userId) return "other_employee";
  return mine ? "unknown" : "none";
}

/**
 * Registers the phone automatically when the employee has none and nobody else holds it, and otherwise
 * reports whether it is their registered phone. The partial unique indexes on `device_registrations`
 * make concurrent first uses safe: exactly one insert wins.
 */
export async function checkRegistration(
  db: DbOrTx,
  input: {
    userId: string;
    tokenHash: string;
    userAgent: string | null;
    now: Date;
    actor: AuditActor;
    requestId?: string | null;
    ip?: string | null;
  },
): Promise<RegistrationStatus> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const status = await registrationStatus(db, input.userId, input.tokenHash);
    if (status !== "none") return status;
    const [inserted] = await db
      .insert(deviceRegistrations)
      .values({
        userId: input.userId,
        deviceTokenHash: input.tokenHash,
        userAgent: input.userAgent,
        source: "first_use",
        registeredAt: input.now,
      })
      .onConflictDoNothing()
      .returning();
    if (inserted) {
      await audit(db, input.actor, {
        action: "device.registered",
        entityType: "device_registration",
        entityId: inserted.id,
        after: { userId: input.userId, source: "first_use", userAgent: input.userAgent },
        requestId: input.requestId ?? null,
        ip: input.ip ?? null,
      });
      return "auto_registered";
    }
    // Lost a race: another request registered this employee or this phone. Re-read once.
  }
  const final = await registrationStatus(db, input.userId, input.tokenHash);
  return final === "none" ? "unknown" : final;
}

/**
 * Clears the phone description on registrations that ended, and requests decided or cancelled, before the
 * cutoff. The records themselves stay for the audit trail.
 */
export async function purgeOldPhoneDetails(db: DbOrTx, cutoff: Date) {
  const registrations = await db
    .update(deviceRegistrations)
    .set({ userAgent: null })
    .where(
      and(
        isNotNull(deviceRegistrations.endedAt),
        lt(deviceRegistrations.endedAt, cutoff),
        isNotNull(deviceRegistrations.userAgent),
      ),
    )
    .returning({ id: deviceRegistrations.id });
  const requests = await db
    .update(deviceChangeRequests)
    .set({ userAgent: null })
    .where(
      and(
        ne(deviceChangeRequests.status, "pending"),
        isNotNull(deviceChangeRequests.decidedAt),
        lt(deviceChangeRequests.decidedAt, cutoff),
        isNotNull(deviceChangeRequests.userAgent),
      ),
    )
    .returning({ id: deviceChangeRequests.id });
  return { registrations: registrations.length, requests: requests.length };
}
