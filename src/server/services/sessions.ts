import { and, eq, isNull } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import {
  dutyAssignments,
  tempVerifierGrants,
  user,
  verificationSessions,
  workplaces,
  type VerificationSession,
} from "../db/schema";
import { audit } from "../audit";
import { activeDutiesFor, isGrantActive, resolveAuthority } from "../authority";
import { can, loadAccess } from "../access";
import { addHours, dbNow } from "../clock";
import { env } from "../env";
import { fail } from "../errors";
import { raiseFlag } from "../flags";
import { evaluateGeofence } from "@/lib/geo";
import { getSettings, type Settings } from "../settings";
import { scanUrl, signToken } from "../tokens";
import { auditActor, auditMeta, type ServiceCtx } from "./context";

export const locationSchema = z
  .object({
    lat: z.number().min(-90).max(90),
    lng: z.number().min(-180).max(180),
    accuracy: z.number().min(0).max(100000).nullish(),
  })
  .nullish();

export const startSessionSchema = z.object({
  workplaceId: z.uuid(),
  location: locationSchema,
});

type AuthorityChoice = {
  authorityType: "duty" | "temporary" | "manager";
  dutyAssignmentId: string | null;
  tempGrantId: string | null;
  authorisedById: string | null;
  originalLeadId: string | null;
  authorityStartsAt: Date;
  authorityEndsAt: Date;
};

/** Picks the strongest authority the actor holds at this workplace right now: duty, then temporary, then manager. */
export async function authorityFor(
  conn: DbOrTx,
  actor: { id: string; role: string; isLeadEligible: boolean },
  workplaceId: string,
  now: Date,
  s: Settings,
): Promise<AuthorityChoice | { error: "OUTSIDE_DUTY_WINDOW" | "FORBIDDEN"; message: string }> {
  if (actor.isLeadEligible) {
    const [duty] = await activeDutiesFor(conn, { leadId: actor.id, workplaceId }, now, s.duty_grace_min);
    if (duty) {
      return {
        authorityType: "duty",
        dutyAssignmentId: duty.id,
        tempGrantId: null,
        authorisedById: duty.createdBy,
        originalLeadId: null,
        authorityStartsAt: duty.startsAt,
        authorityEndsAt: duty.endsAt,
      };
    }
  }
  const grants = await conn
    .select()
    .from(tempVerifierGrants)
    .where(
      and(
        eq(tempVerifierGrants.granteeId, actor.id),
        eq(tempVerifierGrants.workplaceId, workplaceId),
        eq(tempVerifierGrants.status, "approved"),
        isNull(tempVerifierGrants.revokedAt),
      ),
    );
  const grant = grants.find((g) => isGrantActive(g, now));
  if (grant) {
    return {
      authorityType: "temporary",
      dutyAssignmentId: null,
      tempGrantId: grant.id,
      authorisedById: grant.decidedBy,
      originalLeadId: grant.originalLeadId,
      authorityStartsAt: grant.validFrom!,
      authorityEndsAt: grant.validUntil!,
    };
  }
  if (can(await loadAccess(conn, actor.id), "sessions.verify", workplaceId)) {
    return {
      authorityType: "manager",
      dutyAssignmentId: null,
      tempGrantId: null,
      authorisedById: null,
      originalLeadId: null,
      authorityStartsAt: now,
      authorityEndsAt: addHours(now, s.manager_session_max_h),
    };
  }
  if (actor.isLeadEligible) {
    return {
      error: "OUTSIDE_DUTY_WINDOW",
      message: "You have no duty assignment here at this time.",
    };
  }
  return {
    error: "FORBIDDEN",
    message: "You are not authorised to verify attendance here right now.",
  };
}

async function closeStaleSessions(conn: DbOrTx, verifierId: string, now: Date, s: Settings) {
  const open = await conn
    .select()
    .from(verificationSessions)
    .where(and(eq(verificationSessions.verifierId, verifierId), isNull(verificationSessions.endedAt)));
  for (const session of open) {
    const check = await resolveAuthority(conn, session, now, s);
    if (check.valid) return session;
    await conn
      .update(verificationSessions)
      .set({ endedAt: now, endReason: "authority_expired" })
      .where(eq(verificationSessions.id, session.id));
  }
  return null;
}

export async function startSession(ctx: ServiceCtx, input: z.input<typeof startSessionSchema>) {
  const data = startSessionSchema.parse(input);
  return db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ctx.actor.id)).for("update");
    const now = ctx.now ?? (await dbNow(tx));
    const s = await getSettings(tx);
    const [workplace] = await tx.select().from(workplaces).where(eq(workplaces.id, data.workplaceId));
    if (!workplace || !workplace.active) fail("NOT_FOUND", "Workplace not found.");

    const stillActive = await closeStaleSessions(tx, ctx.actor.id, now, s);
    if (stillActive) fail("ACTIVE_SESSION_EXISTS", "You already have an active verification session.");

    const choice = await authorityFor(tx, ctx.actor, data.workplaceId, now, s);
    if ("error" in choice) fail(choice.error, choice.message);

    const geo = evaluateGeofence(data.location ?? null, workplace);
    const [session] = await tx
      .insert(verificationSessions)
      .values({
        verifierId: ctx.actor.id,
        workplaceId: data.workplaceId,
        ...choice,
        startedAt: now,
        startGeoStatus: geo.status,
      })
      .returning();

    const flags: string[] = [];
    if (geo.status !== "inside") {
      await raiseFlag(tx, {
        employeeId: ctx.actor.id,
        workplaceId: data.workplaceId,
        sessionId: session.id,
        type: "verifier_outside_geofence",
        now,
        note:
          geo.status === "unavailable"
            ? "Verifier location unavailable at session start."
            : `Verifier about ${Math.round(geo.distanceM!)} m from workplace.`,
      });
      flags.push("verifier_outside_geofence");
    }
    await audit(tx, auditActor(ctx), {
      action: "session.start",
      entityType: "verification_session",
      entityId: session.id,
      after: { ...session, startGeoStatus: geo.status },
      ...auditMeta(ctx),
    });
    return { session, flags };
  });
}

export async function getOwnActiveSession(ctx: ServiceCtx) {
  const now = ctx.now ?? (await dbNow(db));
  const s = await getSettings(db);
  const open = await db
    .select()
    .from(verificationSessions)
    .where(and(eq(verificationSessions.verifierId, ctx.actor.id), isNull(verificationSessions.endedAt)));
  for (const session of open) {
    if ((await resolveAuthority(db, session, now, s)).valid) return { session, now };
  }
  return { session: null, now };
}

async function loadOwnSession(conn: DbOrTx, actorId: string, sessionId: string): Promise<VerificationSession> {
  const [session] = await conn.select().from(verificationSessions).where(eq(verificationSessions.id, sessionId));
  if (!session || session.verifierId !== actorId) fail("NOT_FOUND", "Session not found.");
  return session;
}

export async function issueQrToken(ctx: ServiceCtx, sessionId: string) {
  const now = ctx.now ?? (await dbNow(db));
  const s = await getSettings(db);
  const session = await loadOwnSession(db, ctx.actor.id, sessionId);
  const check = await resolveAuthority(db, session, now, s);
  if (!check.valid) fail(check.code, check.message);
  const { token, expiresIn } = signToken(env().QR_SECRETS, session.id, now, {
    windowS: s.qr_window_s,
    overlapS: s.qr_overlap_s,
  });
  return {
    url: scanUrl(env().APP_URL, token),
    expiresIn,
    serverTime: now.toISOString(),
    authorityEndsAt: session.authorityEndsAt.toISOString(),
  };
}

export async function endSession(ctx: ServiceCtx, sessionId: string) {
  return db.transaction(async (tx) => {
    const session = await loadOwnSession(tx, ctx.actor.id, sessionId);
    if (session.endedAt) return session;
    const now = ctx.now ?? (await dbNow(tx));
    const [row] = await tx
      .update(verificationSessions)
      .set({ endedAt: now, endReason: "manual" })
      .where(eq(verificationSessions.id, sessionId))
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "session.end",
      entityType: "verification_session",
      entityId: sessionId,
      before: { endedAt: null },
      after: { endedAt: now, endReason: "manual" },
      ...auditMeta(ctx),
    });
    return row;
  });
}

/** Ends open sessions tied to a revoked grant so tokens stop immediately. */
export async function endSessionsForGrant(conn: DbOrTx, grantId: string, now: Date) {
  await conn
    .update(verificationSessions)
    .set({ endedAt: now, endReason: "revoked" })
    .where(and(eq(verificationSessions.tempGrantId, grantId), isNull(verificationSessions.endedAt)));
}

export async function sessionWithDetails(conn: DbOrTx, sessionId: string) {
  const [row] = await conn
    .select({
      session: verificationSessions,
      workplace: workplaces,
      verifierName: user.name,
      dutyIsException: dutyAssignments.isException,
    })
    .from(verificationSessions)
    .innerJoin(workplaces, eq(workplaces.id, verificationSessions.workplaceId))
    .innerJoin(user, eq(user.id, verificationSessions.verifierId))
    .leftJoin(dutyAssignments, eq(dutyAssignments.id, verificationSessions.dutyAssignmentId))
    .where(eq(verificationSessions.id, sessionId));
  return row ?? null;
}

export const storeSessionSchema = z.object({ location: locationSchema });

/**
 * Starts the store device's session in its paired browser, or returns the one already running (D-41).
 * Like any verifier, its location is checked at every start and a location outside the workplace is flagged.
 */
export async function startStoreSession(
  ctx: ServiceCtx,
  store: { pairingId: string; workplaceId: string },
  input: z.input<typeof storeSessionSchema>,
) {
  const data = storeSessionSchema.parse(input);
  return db.transaction(async (tx) => {
    await tx.select({ id: user.id }).from(user).where(eq(user.id, ctx.actor.id)).for("update");
    const now = ctx.now ?? (await dbNow(tx));
    const s = await getSettings(tx);
    const [workplace] = await tx.select().from(workplaces).where(eq(workplaces.id, store.workplaceId));
    if (!workplace || !workplace.active) fail("NOT_FOUND", "Workplace not found.");

    const running = await closeStaleSessions(tx, ctx.actor.id, now, s);
    if (running) return { session: running, flags: [] as string[], started: false };

    const geo = evaluateGeofence(data.location ?? null, workplace);
    const [session] = await tx
      .insert(verificationSessions)
      .values({
        verifierId: ctx.actor.id,
        workplaceId: workplace.id,
        authorityType: "store_device",
        dutyAssignmentId: null,
        tempGrantId: null,
        authorisedById: null,
        originalLeadId: null,
        authorityStartsAt: now,
        authorityEndsAt: addHours(now, s.store_device_session_max_h),
        startedAt: now,
        startGeoStatus: geo.status,
        storePairingId: store.pairingId,
      })
      .returning();

    const flags: string[] = [];
    if (geo.status !== "inside") {
      await raiseFlag(tx, {
        employeeId: ctx.actor.id,
        workplaceId: workplace.id,
        sessionId: session.id,
        type: "verifier_outside_geofence",
        now,
        note:
          geo.status === "unavailable"
            ? "Store device location unavailable at session start."
            : `Store device about ${Math.round(geo.distanceM!)} m from workplace.`,
      });
      flags.push("verifier_outside_geofence");
    }
    await audit(tx, auditActor(ctx), {
      action: "session.start",
      entityType: "verification_session",
      entityId: session.id,
      after: { ...session, startGeoStatus: geo.status },
      ...auditMeta(ctx),
    });
    return { session, flags, started: true };
  });
}
