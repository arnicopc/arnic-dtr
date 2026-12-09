import { and, eq, gt, isNull, lte } from "drizzle-orm";
import type { DbOrTx } from "./db";
import {
  dutyAssignments,
  storeDevicePairings,
  tempVerifierGrants,
  user,
  verificationSessions,
  workplaces,
  type DutyAssignment,
  type TempVerifierGrant,
  type VerificationSession,
} from "./db/schema";
import { addMinutes } from "./clock";
import { can, loadAccess } from "./access";
import type { Settings } from "./settings";

export type AuthorityCheck =
  | { valid: true }
  | {
      valid: false;
      code: "SESSION_INACTIVE" | "AUTHORITY_EXPIRED";
      message: string;
    };

/** Duty authority runs from (start - grace) to end, and a cancelled assignment gives none. */
export function dutyWindow(duty: Pick<DutyAssignment, "startsAt" | "endsAt">, graceMin: number) {
  return { from: addMinutes(duty.startsAt, -graceMin), until: duty.endsAt };
}

export function isDutyActive(duty: DutyAssignment, now: Date, graceMin: number): boolean {
  if (duty.cancelledAt) return false;
  const w = dutyWindow(duty, graceMin);
  return now >= w.from && now < w.until;
}

export function isGrantActive(grant: TempVerifierGrant, now: Date): boolean {
  return (
    grant.status === "approved" &&
    !grant.revokedAt &&
    !!grant.validFrom &&
    !!grant.validUntil &&
    now >= grant.validFrom &&
    now < grant.validUntil
  );
}

/** Duty assignments for a lead (or anyone) whose window, including grace, contains `now`. */
export async function activeDutiesFor(
  db: DbOrTx,
  filter: { leadId?: string; workplaceId?: string },
  now: Date,
  graceMin: number,
): Promise<DutyAssignment[]> {
  const conds = [
    isNull(dutyAssignments.cancelledAt),
    lte(dutyAssignments.startsAt, addMinutes(now, graceMin)),
    gt(dutyAssignments.endsAt, now),
  ];
  if (filter.leadId) conds.push(eq(dutyAssignments.leadId, filter.leadId));
  if (filter.workplaceId) conds.push(eq(dutyAssignments.workplaceId, filter.workplaceId));
  return db
    .select()
    .from(dutyAssignments)
    .where(and(...conds))
    .orderBy(dutyAssignments.startsAt);
}

export async function isLeadOnDuty(db: DbOrTx, userId: string, now: Date, graceMin: number, workplaceId?: string) {
  const duties = await activeDutiesFor(db, { leadId: userId, workplaceId }, now, graceMin);
  return duties.length > 0;
}

/** Re-checks a session's authority against current data. Called on every token, scan and confirmation. */
export async function resolveAuthority(
  db: DbOrTx,
  session: VerificationSession,
  now: Date,
  s: Settings,
): Promise<AuthorityCheck> {
  if (session.endedAt) {
    return {
      valid: false,
      code: "SESSION_INACTIVE",
      message: "This verification session has ended.",
    };
  }
  const [verifier] = await db.select({ active: user.active }).from(user).where(eq(user.id, session.verifierId));
  if (!verifier?.active) {
    return {
      valid: false,
      code: "SESSION_INACTIVE",
      message: "The verifier is no longer active.",
    };
  }

  switch (session.authorityType) {
    case "duty": {
      const [duty] = await db.select().from(dutyAssignments).where(eq(dutyAssignments.id, session.dutyAssignmentId!));
      if (!duty || !isDutyActive(duty, now, s.duty_grace_min)) {
        return {
          valid: false,
          code: "AUTHORITY_EXPIRED",
          message: "The lead's duty window has ended.",
        };
      }
      return { valid: true };
    }
    case "temporary": {
      const [grant] = await db.select().from(tempVerifierGrants).where(eq(tempVerifierGrants.id, session.tempGrantId!));
      if (!grant || !isGrantActive(grant, now)) {
        return {
          valid: false,
          code: "AUTHORITY_EXPIRED",
          message: "Temporary verifier authority has expired or was revoked.",
        };
      }
      return { valid: true };
    }
    case "store_device": {
      // D-41: valid only while the session's browser is still the device's paired browser.
      if (now >= session.authorityEndsAt) {
        return {
          valid: false,
          code: "AUTHORITY_EXPIRED",
          message: "The store device session has reached its time limit.",
        };
      }
      const [pairing] = await db
        .select({ endedAt: storeDevicePairings.endedAt, isStoreDevice: user.isStoreDevice })
        .from(storeDevicePairings)
        .innerJoin(user, eq(user.id, storeDevicePairings.storeDeviceId))
        .where(eq(storeDevicePairings.id, session.storePairingId!));
      const [workplace] = await db
        .select({ active: workplaces.active })
        .from(workplaces)
        .where(eq(workplaces.id, session.workplaceId));
      if (!pairing || pairing.endedAt || !pairing.isStoreDevice || !workplace?.active) {
        return {
          valid: false,
          code: "AUTHORITY_EXPIRED",
          message: "This store device has been unpaired or disabled.",
        };
      }
      return { valid: true };
    }
    case "manager": {
      if (now >= session.authorityEndsAt) {
        return { valid: false, code: "AUTHORITY_EXPIRED", message: "The manager session has reached its time limit." };
      }
      if (!can(await loadAccess(db, session.verifierId), "sessions.verify", session.workplaceId)) {
        return {
          valid: false,
          code: "AUTHORITY_EXPIRED",
          message: "This verifier no longer has permission to verify here.",
        };
      }
      return { valid: true };
    }
  }
}

/** Sessions at a workplace that are open and whose authority is still valid now. */
export async function activeSessionsAt(db: DbOrTx, workplaceId: string, now: Date, s: Settings) {
  const open = await db
    .select()
    .from(verificationSessions)
    .where(and(eq(verificationSessions.workplaceId, workplaceId), isNull(verificationSessions.endedAt)));
  const active: VerificationSession[] = [];
  for (const session of open) {
    if ((await resolveAuthority(db, session, now, s)).valid) active.push(session);
  }
  return active;
}
