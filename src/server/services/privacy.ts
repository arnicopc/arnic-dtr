import { and, desc, eq, isNull, lt, notInArray, sql } from "drizzle-orm";
import { db } from "../db";
import {
  attendanceEvents,
  attendanceEvidence,
  attendanceFlags,
  correctionRequests,
  devices,
  privacyNoticeAcceptances,
  scanAttempts,
  user,
} from "../db/schema";
import { audit, SYSTEM_ACTOR } from "../audit";
import { getSettings } from "../settings";
import type { ServiceCtx } from "./context";
import { deviceChangeRequests, deviceRegistrations, payRates } from "../db/schema";
import { describePhone } from "@/lib/user-agent";
import { COLUMN, loadProfile, maskedProfile, readProtected } from "./pay-records";
import { getPayslip, myPayslips } from "./payslips";
import { formatProtected, PROTECTED_FIELDS } from "@/lib/gov-ids";

/** Everything the system holds about the signed-in employee, excluding other people's data. */
export async function exportMyData(ctx: ServiceCtx) {
  const id = ctx.actor.id;
  const [profile] = await db
    .select({
      id: user.id,
      username: user.username,
      name: user.name,
      email: user.email,
      role: user.role,
      homeWorkplaceId: user.homeWorkplaceId,
      createdAt: user.createdAt,
    })
    .from(user)
    .where(eq(user.id, id));
  const events = await db
    .select({ event: attendanceEvents, evidence: attendanceEvidence })
    .from(attendanceEvents)
    .leftJoin(attendanceEvidence, eq(attendanceEvidence.eventId, attendanceEvents.id))
    .where(eq(attendanceEvents.employeeId, id))
    .orderBy(desc(attendanceEvents.effectiveAt));
  const flags = await db.select().from(attendanceFlags).where(eq(attendanceFlags.employeeId, id));
  const corrections = await db.select().from(correctionRequests).where(eq(correctionRequests.employeeId, id));
  const myDevices = await db
    .select({ id: devices.id, userAgent: devices.userAgent, firstSeen: devices.firstSeen, lastSeen: devices.lastSeen })
    .from(devices)
    .where(eq(devices.userId, id));
  const phoneRegistrations = await db
    .select()
    .from(deviceRegistrations)
    .where(eq(deviceRegistrations.userId, id))
    .orderBy(desc(deviceRegistrations.registeredAt));
  const phoneRequests = await db
    .select()
    .from(deviceChangeRequests)
    .where(eq(deviceChangeRequests.userId, id))
    .orderBy(desc(deviceChangeRequests.requestedAt));
  const acceptances = await db.select().from(privacyNoticeAcceptances).where(eq(privacyNoticeAcceptances.userId, id));
  return {
    exportedAt: new Date().toISOString(),
    profile,
    attendance: events.map(({ event, evidence }) => ({
      id: event.id,
      type: event.eventType,
      effectiveAt: event.effectiveAt,
      recordedAt: event.recordedAt,
      source: event.source,
      verificationStatus: event.verificationStatus,
      verifierType: event.verifierType,
      geoStatus: event.geoStatus,
      distanceBand: event.distanceBand,
      exceptionReason: event.exceptionReason,
      voidsEventId: event.voidsEventId,
      evidence:
        evidence && !evidence.purgedAt
          ? {
              latitude: evidence.latitude,
              longitude: evidence.longitude,
              accuracyM: evidence.accuracyM,
              ip: evidence.ip,
              userAgent: evidence.userAgent,
              capturedAt: evidence.capturedAt,
            }
          : null,
    })),
    flags: flags.map((f) => ({
      id: f.id,
      eventId: f.eventId,
      type: f.type,
      status: f.status,
      note: f.note,
      resolutionReason: f.resolutionReason,
      createdAt: f.createdAt,
    })),
    corrections,
    devices: myDevices,
    registeredPhones: phoneRegistrations.map((r) => ({
      phone: r.userAgent ? describePhone(r.userAgent) : null,
      userAgent: r.userAgent,
      source: r.source,
      registeredAt: r.registeredAt,
      endedAt: r.endedAt,
      endedReason: r.endedReason,
      endedNote: r.endedNote,
    })),
    phoneRequests: phoneRequests.map((r) => ({
      phone: r.userAgent ? describePhone(r.userAgent) : null,
      status: r.status,
      reason: r.reason,
      requestedAt: r.requestedAt,
      decidedAt: r.decidedAt,
      decisionReason: r.decisionReason,
    })),
    privacyNoticeAcceptances: acceptances,
    ...(await payData(ctx)),
  };
}

/** The employee's own pay record (their numbers in full: it is their data) and released payslips. */
async function payData(ctx: ServiceCtx) {
  const profile = await loadProfile(db, ctx.actor.id);
  const record = profile
    ? {
        ...maskedProfile(profile),
        protected: Object.fromEntries(
          PROTECTED_FIELDS.map((f) => {
            const digits = profile[COLUMN[f]] ? readProtected(profile, f) : null;
            return [f, digits ? formatProtected(f, digits) : null];
          }),
        ),
      }
    : null;
  const rates = await db.select().from(payRates).where(eq(payRates.userId, ctx.actor.id));
  const slips = [];
  for (const s of await myPayslips(ctx)) slips.push(await getPayslip(ctx, s.id));
  return {
    payRecord: record,
    dailyRates: rates.map((r) => ({ dailyRateCentavos: r.dailyRateCentavos, effectiveFrom: r.effectiveFrom })),
    payslips: slips,
  };
}

/**
 * Removes raw location, IP, user agent and device links older than the retention period.
 * Evidence tied to an open flag or pending correction is held until the review closes and the
 * retention period has passed again since the decision.
 */
export async function purgeExpiredEvidence(now: Date) {
  const s = await getSettings(db);
  const cutoff = new Date(now.getTime() - s.evidence_retention_days * 86400 * 1000);

  const held = await db.execute<{ event_id: string }>(sql`
    select f.event_id from attendance_flags f
      where f.event_id is not null and not f.informational and (f.status = 'open' or f.resolved_at > ${cutoff})
    union
    select c.target_event_id from correction_requests c
      where c.target_event_id is not null and (c.status = 'pending' or c.reviewed_at > ${cutoff})
  `);
  const heldIds = held.rows.map((r) => r.event_id).filter(Boolean);

  const evidence = await db
    .update(attendanceEvidence)
    .set({
      latitude: null,
      longitude: null,
      accuracyM: null,
      distanceM: null,
      ip: null,
      userAgent: null,
      deviceId: null,
      purgedAt: now,
    })
    .where(
      and(
        lt(attendanceEvidence.capturedAt, cutoff),
        isNull(attendanceEvidence.purgedAt),
        heldIds.length ? notInArray(attendanceEvidence.eventId, heldIds) : undefined,
      ),
    )
    .returning({ id: attendanceEvidence.eventId });

  const attempts = await db
    .update(scanAttempts)
    .set({ ip: null, userAgent: null, deviceId: null, purgedAt: now })
    .where(and(lt(scanAttempts.createdAt, cutoff), isNull(scanAttempts.purgedAt)))
    .returning({ id: scanAttempts.id });

  const result = {
    evidence: evidence.length,
    scanAttempts: attempts.length,
    held: heldIds.length,
  };
  await audit(db, SYSTEM_ACTOR, {
    action: "maintenance.purge_evidence",
    entityType: "maintenance",
    entityId: now.toISOString(),
    after: result,
  });
  return result;
}
