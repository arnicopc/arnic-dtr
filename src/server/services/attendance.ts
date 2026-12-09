import { and, eq, gte, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx, type Tx } from "../db";
import {
  attendanceEvents,
  attendanceEvidence,
  attendanceFlags,
  devices,
  scanAttempts,
  user,
  verificationSessions,
  workplaces,
  type AttendanceEvent,
  type VerificationSession,
} from "../db/schema";
import { isLeadOnDuty, resolveAuthority } from "../authority";
import { addSeconds, dbNow, secondsBetween } from "../clock";
import { randomToken, sha256 } from "../crypto";
import { checkRegistration, deviceUsedByOtherAccount, resolveDevice } from "../devices";
import { env } from "../env";
import { fail } from "../errors";
import { raiseFlag, type FlagType } from "../flags";
import { canVerify } from "../policies";
import { hitRateLimit } from "../rate-limit";
import { getSettings } from "../settings";
import { verifyToken } from "../tokens";
import { lockEmployee } from "../tx";
import { evaluateGeofence, type Location } from "@/lib/geo";
import { startOfLocalDay } from "@/lib/time";
import {
  getAttendanceState,
  stateFromEvents,
  suggestedAction,
  loadEmployeeEvents,
  type ClockAction,
} from "../attendance/state";
import { locationSchema, sessionWithDetails } from "./sessions";
import { auditActor, auditMeta, type ServiceCtx } from "./context";

export const scanSchema = z.object({ token: z.string().min(10).max(500) });

export const confirmSchema = z.object({
  nonce: z.string().min(20).max(200),
  action: z.enum(["clock_in", "clock_out"]),
  location: locationSchema,
  acknowledgeQuickReversal: z.boolean().optional(),
});

type AttemptResult = (typeof scanAttempts.$inferInsert)["result"];

async function logAttempt(
  conn: DbOrTx,
  ctx: ServiceCtx,
  now: Date,
  values: {
    result: AttemptResult;
    sessionId?: string | null;
    tokenWindow?: number | null;
    deviceId?: string | null;
  },
) {
  const [row] = await conn
    .insert(scanAttempts)
    .values({
      employeeId: ctx.actor.id,
      sessionId: values.sessionId ?? null,
      tokenWindow: values.tokenWindow ?? null,
      result: values.result,
      ip: ctx.meta?.ip ?? null,
      userAgent: ctx.meta?.userAgent ?? null,
      deviceId: values.deviceId ?? null,
      createdAt: now,
    })
    .returning();
  return row;
}

export function verifierTypeFor(session: VerificationSession, dutyIsException: boolean | null) {
  switch (session.authorityType) {
    case "duty":
      return dutyIsException ? ("duty_exception" as const) : ("duty_lead" as const);
    case "temporary":
      return "temporary" as const;
    case "manager":
      return "manager" as const;
    case "store_device":
      return "store_device" as const;
  }
}

/**
 * Step 1 of attendance: validates a scanned QR token and issues a single-use confirmation nonce.
 * Every attempt is logged, including rejections, so the verifier's attention list can show them.
 */
export async function scanToken(ctx: ServiceCtx, input: z.input<typeof scanSchema>) {
  const { token } = scanSchema.parse(input);
  const now = ctx.now ?? (await dbNow(db));
  const s = await getSettings(db);

  const userLimit = await hitRateLimit(db, `scan:u:${ctx.actor.id}`, s.scan_rate_per_min, 60, now);
  const ipLimit = ctx.meta?.ip
    ? await hitRateLimit(db, `scan:ip:${ctx.meta.ip}`, s.scan_rate_per_ip_min, 60, now)
    : { allowed: true };
  if (!userLimit.allowed || !ipLimit.allowed) {
    await logAttempt(db, ctx, now, { result: "rate_limited" });
    fail("RATE_LIMITED", "Too many scans. Wait a minute and try again.");
  }

  const check = verifyToken(env().QR_SECRETS, token, now, {
    windowS: s.qr_window_s,
    overlapS: s.qr_overlap_s,
  });
  const knownSession =
    check.sessionId && /^[0-9a-f-]{36}$/i.test(check.sessionId)
      ? (await db.select().from(verificationSessions).where(eq(verificationSessions.id, check.sessionId)))[0]
      : undefined;

  if (!check.ok) {
    await logAttempt(db, ctx, now, {
      result: check.reason === "expired" ? "expired" : "invalid_signature",
      sessionId: knownSession?.id,
      tokenWindow: check.window ?? null,
    });
    if (check.reason === "expired")
      fail("QR_EXPIRED", "This code has expired. Scan the code currently on the verifier's screen.");
    fail("QR_INVALID", "This code isn't a valid DTR attendance code.");
  }
  if (!knownSession) {
    await logAttempt(db, ctx, now, {
      result: "invalid_signature",
      tokenWindow: check.window,
    });
    fail("QR_INVALID", "This code isn't a valid DTR attendance code.");
  }

  const authority = await resolveAuthority(db, knownSession, now, s);
  if (!authority.valid) {
    await logAttempt(db, ctx, now, {
      result: "session_inactive",
      sessionId: knownSession.id,
      tokenWindow: check.window,
    });
    fail(authority.code, authority.message);
  }

  const employeeIsLeadOnDuty = await isLeadOnDuty(db, ctx.actor.id, now, s.duty_grace_min);
  const policy = canVerify({
    verifierId: knownSession.verifierId,
    authorityType: knownSession.authorityType,
    employeeId: ctx.actor.id,
    employeeIsLeadOnDuty,
  });
  if (!policy.ok) {
    await logAttempt(db, ctx, now, {
      result: policy.code === "SELF_VERIFY" ? "self_verify" : "policy_denied",
      sessionId: knownSession.id,
      tokenWindow: check.window,
    });
    fail(policy.code, policy.message);
  }

  const state = await getAttendanceState(db, ctx.actor.id);
  const action = suggestedAction(state);
  const nonce = randomToken(32);
  const device = await resolveDevice(db, ctx.actor.id, ctx.meta?.deviceToken ?? null, ctx.meta?.userAgent ?? null, now);
  const [attempt] = await db
    .insert(scanAttempts)
    .values({
      employeeId: ctx.actor.id,
      sessionId: knownSession.id,
      tokenWindow: check.window,
      result: "accepted",
      suggestedAction: action,
      nonceHash: sha256(nonce),
      nonceExpiresAt: addSeconds(now, s.nonce_ttl_s),
      ip: ctx.meta?.ip ?? null,
      userAgent: ctx.meta?.userAgent ?? null,
      deviceId: device?.deviceId ?? null,
      createdAt: now,
    })
    .returning();

  const details = (await sessionWithDetails(db, knownSession.id))!;
  const last = state.lastEvent;
  return {
    nonce,
    expiresAt: attempt.nonceExpiresAt!.toISOString(),
    serverTime: now.toISOString(),
    suggestedAction: action,
    recent: last
      ? {
          type: last.eventType as ClockAction,
          at: last.recordedAt.toISOString(),
          secondsAgo: Math.round(secondsBetween(last.recordedAt, now)),
        }
      : null,
    cooldownS: s.cooldown_s,
    verifier: {
      id: knownSession.verifierId,
      name: details.verifierName,
      verifierType: verifierTypeFor(knownSession, details.dutyIsException),
      authorityEndsAt: knownSession.authorityEndsAt.toISOString(),
    },
    workplace: {
      id: details.workplace.id,
      name: details.workplace.name,
      timezone: details.workplace.timezone,
    },
  };
}

export type ConfirmResult = {
  duplicate: boolean;
  event: {
    id: string;
    type: ClockAction;
    at: string;
    reference: string;
    verifier: { id: string; name: string; type: string };
    workplace: { name: string; timezone: string };
    geoStatus: string | null;
  };
  flags: FlagType[];
};

async function summarise(
  conn: DbOrTx,
  event: AttendanceEvent,
  flags: FlagType[],
  duplicate: boolean,
): Promise<ConfirmResult> {
  const [verifier] = await conn.select({ name: user.name }).from(user).where(eq(user.id, event.verifierId!));
  const [workplace] = await conn.select().from(workplaces).where(eq(workplaces.id, event.workplaceId));
  return {
    duplicate,
    event: {
      id: event.id,
      type: event.eventType as ClockAction,
      at: event.recordedAt.toISOString(),
      reference: event.id.slice(0, 8).toUpperCase(),
      verifier: {
        id: event.verifierId!,
        name: verifier?.name ?? "",
        type: event.verifierType!,
      },
      workplace: { name: workplace.name, timezone: workplace.timezone },
      geoStatus: event.geoStatus,
    },
    flags,
  };
}

/** Flags the shift's clock-in once when a shift runs longer than the maximum. */
export async function flagLongShift(conn: DbOrTx, clockIn: AttendanceEvent, now: Date, note: string) {
  const [existing] = await conn
    .select({ id: attendanceFlags.id })
    .from(attendanceFlags)
    .where(and(eq(attendanceFlags.eventId, clockIn.id), eq(attendanceFlags.type, "long_shift")));
  if (existing) return false;
  await raiseFlag(conn, {
    employeeId: clockIn.employeeId,
    workplaceId: clockIn.workplaceId,
    eventId: clockIn.id,
    type: "long_shift",
    now,
    note,
  });
  return true;
}

type EvidenceInput = {
  location: Location | null | undefined;
  workplace: {
    latitude: number;
    longitude: number;
    geofenceRadiusM: number;
    timezone: string;
  };
};

/** Records evidence and raises geofence and device flags for a newly inserted event. */
export async function recordEvidenceAndSignals(
  tx: Tx,
  ctx: ServiceCtx,
  event: AttendanceEvent,
  input: EvidenceInput,
  now: Date,
  device: Awaited<ReturnType<typeof resolveDevice>>,
): Promise<FlagType[]> {
  const geo = evaluateGeofence(input.location ?? null, input.workplace);
  await tx.insert(attendanceEvidence).values({
    eventId: event.id,
    latitude: input.location?.lat ?? null,
    longitude: input.location?.lng ?? null,
    accuracyM: input.location?.accuracy ?? null,
    distanceM: geo.distanceM,
    ip: ctx.meta?.ip ?? null,
    userAgent: ctx.meta?.userAgent ?? null,
    deviceId: device?.deviceId ?? null,
    capturedAt: now,
  });

  const flags: FlagType[] = [];
  const base = {
    employeeId: event.employeeId,
    workplaceId: event.workplaceId,
    eventId: event.id,
    now,
  };
  if (geo.status === "outside") {
    await raiseFlag(tx, {
      ...base,
      type: "outside_geofence",
      note: `About ${Math.round(geo.distanceM!)} m from workplace.`,
    });
    flags.push("outside_geofence");
  } else if (geo.status === "unavailable") {
    await raiseFlag(tx, { ...base, type: "gps_unavailable" });
    flags.push("gps_unavailable");
  }

  if (device) {
    // Registered phones (BR-63) replace the old `new_device` signal.
    const registration = await checkRegistration(tx, {
      userId: event.employeeId,
      tokenHash: device.tokenHash,
      userAgent: ctx.meta?.userAgent ?? null,
      now,
      actor: auditActor(ctx),
      ...auditMeta(ctx),
    });
    if (registration === "unknown" || registration === "other_employee") {
      await raiseFlag(tx, {
        ...base,
        type: "unregistered_device",
        note:
          registration === "other_employee"
            ? "Phone registered to another employee."
            : "Not the employee's registered phone.",
      });
      flags.push("unregistered_device");
    }
    const dayStart = startOfLocalDay(now, input.workplace.timezone);
    if (await deviceUsedByOtherAccount(tx, device.tokenHash, event.employeeId, dayStart)) {
      await raiseFlag(tx, {
        ...base,
        type: "shared_device",
        note: "This device recorded attendance for another account today.",
      });
      flags.push("shared_device");
      const others = await tx
        .select({
          id: attendanceEvents.id,
          employeeId: attendanceEvents.employeeId,
          workplaceId: attendanceEvents.workplaceId,
        })
        .from(attendanceEvidence)
        .innerJoin(devices, eq(devices.id, attendanceEvidence.deviceId))
        .innerJoin(attendanceEvents, eq(attendanceEvents.id, attendanceEvidence.eventId))
        .where(
          and(
            eq(devices.deviceTokenHash, device.tokenHash),
            ne(attendanceEvents.employeeId, event.employeeId),
            gte(attendanceEvents.recordedAt, dayStart),
          ),
        );
      const alreadyFlagged = others.length
        ? await tx
            .select({ eventId: attendanceFlags.eventId })
            .from(attendanceFlags)
            .where(
              and(
                inArray(
                  attendanceFlags.eventId,
                  others.map((o) => o.id),
                ),
                eq(attendanceFlags.type, "shared_device"),
              ),
            )
        : [];
      const flaggedIds = new Set(alreadyFlagged.map((f) => f.eventId));
      for (const other of others) {
        if (flaggedIds.has(other.id)) continue;
        await raiseFlag(tx, {
          employeeId: other.employeeId,
          workplaceId: other.workplaceId,
          eventId: other.id,
          type: "shared_device",
          now,
          note: "This device later recorded attendance for another account.",
        });
      }
    }
  }
  return flags;
}

/** Step 2 of attendance: records the event at server time after re-checking everything. */
export async function confirmAttendance(ctx: ServiceCtx, input: z.input<typeof confirmSchema>): Promise<ConfirmResult> {
  const data = confirmSchema.parse(input);
  return db.transaction(async (tx) => {
    const now = ctx.now ?? (await dbNow(tx));
    const s = await getSettings(tx);
    const [attempt] = await tx
      .select()
      .from(scanAttempts)
      .where(eq(scanAttempts.nonceHash, sha256(data.nonce)))
      .for("update");
    if (!attempt || attempt.employeeId !== ctx.actor.id || !attempt.sessionId) {
      fail("NONCE_INVALID", "This confirmation is not valid. Scan the code again.");
    }
    if (attempt.consumedAt) {
      const [existing] = await tx.select().from(attendanceEvents).where(eq(attendanceEvents.scanAttemptId, attempt.id));
      if (existing) return summarise(tx, existing, [], true);
      fail("NONCE_INVALID", "This confirmation was already used. Scan the code again.");
    }
    if (attempt.result !== "accepted" || !attempt.nonceExpiresAt || attempt.nonceExpiresAt <= now) {
      fail("NONCE_INVALID", "This confirmation has expired. Scan the code again.");
    }

    await lockEmployee(tx, ctx.actor.id);
    const [session] = await tx
      .select()
      .from(verificationSessions)
      .where(eq(verificationSessions.id, attempt.sessionId));
    const authority = await resolveAuthority(tx, session, now, s);
    if (!authority.valid) fail(authority.code, authority.message);
    const policy = canVerify({
      verifierId: session.verifierId,
      authorityType: session.authorityType,
      employeeId: ctx.actor.id,
      employeeIsLeadOnDuty: await isLeadOnDuty(tx, ctx.actor.id, now, s.duty_grace_min),
    });
    if (!policy.ok) fail(policy.code, policy.message);

    const events = await loadEmployeeEvents(tx, ctx.actor.id);
    const state = stateFromEvents(events);
    const last = state.lastEvent;
    const sinceLast = last ? secondsBetween(last.recordedAt, now) : Infinity;

    if (last && last.eventType === data.action && sinceLast < s.cooldown_s) {
      await tx
        .update(scanAttempts)
        .set({ result: "duplicate", consumedAt: now })
        .where(eq(scanAttempts.id, attempt.id));
      return summariseDuplicate(tx, last);
    }
    if (data.action === "clock_in" && state.state === "in") {
      fail("INVALID_STATE", "You are already clocked in.");
    }
    if (data.action === "clock_out" && state.state === "out") {
      fail("INVALID_STATE", "You are not clocked in.");
    }
    const quickReversal = !!last && last.eventType !== data.action && sinceLast < s.cooldown_s;
    if (quickReversal && !data.acknowledgeQuickReversal) {
      fail(
        "QUICK_REVERSAL_ACK_REQUIRED",
        `You ${last!.eventType === "clock_in" ? "clocked in" : "clocked out"} ${Math.round(sinceLast)} seconds ago. Confirm to continue.`,
        {
          lastEvent: {
            type: last!.eventType,
            at: last!.recordedAt.toISOString(),
          },
        },
      );
    }

    const details = (await sessionWithDetails(tx, session.id))!;
    const workplace = details.workplace;
    const geo = evaluateGeofence(data.location ?? null, workplace);
    const device = await resolveDevice(
      tx,
      ctx.actor.id,
      ctx.meta?.deviceToken ?? null,
      ctx.meta?.userAgent ?? null,
      now,
    );

    const [event] = await tx
      .insert(attendanceEvents)
      .values({
        employeeId: ctx.actor.id,
        workplaceId: session.workplaceId,
        eventType: data.action,
        effectiveAt: now,
        recordedAt: now,
        source: "qr",
        verificationStatus: "verified",
        sessionId: session.id,
        scanAttemptId: attempt.id,
        verifierId: session.verifierId,
        verifierType: verifierTypeFor(session, details.dutyIsException),
        originalLeadId: session.originalLeadId,
        authorisedById: session.authorisedById,
        authorityStartsAt: session.authorityStartsAt,
        authorityEndsAt: session.authorityEndsAt,
        tempGrantId: session.tempGrantId,
        geoStatus: geo.status,
        distanceBand: geo.band,
        createdBy: ctx.actor.id,
      })
      .returning();
    await tx.update(scanAttempts).set({ consumedAt: now }).where(eq(scanAttempts.id, attempt.id));

    const flags = await recordEvidenceAndSignals(tx, ctx, event, { location: data.location, workplace }, now, device);
    const base = {
      employeeId: ctx.actor.id,
      workplaceId: session.workplaceId,
      eventId: event.id,
      now,
    };
    if (quickReversal) {
      await raiseFlag(tx, { ...base, type: "quick_reversal" });
      flags.push("quick_reversal");
    }
    if (session.authorityType === "temporary") {
      await raiseFlag(tx, { ...base, type: "temp_verifier_event" });
      flags.push("temp_verifier_event");
    }
    if (details.dutyIsException) {
      await raiseFlag(tx, {
        ...base,
        type: "exception_duty",
        note: "Verified under an exception duty assignment.",
      });
      flags.push("exception_duty");
    }
    if (data.action === "clock_out" && state.openClockIn) {
      const hours = secondsBetween(state.openClockIn.effectiveAt, now) / 3600;
      if (hours > s.max_open_shift_h) {
        await flagLongShift(tx, state.openClockIn, now, `Shift lasted ${hours.toFixed(1)} hours.`);
        flags.push("long_shift");
      }
    }
    return summarise(tx, event, flags, false);
  });
}

async function summariseDuplicate(conn: DbOrTx, last: AttendanceEvent): Promise<ConfirmResult> {
  if (last.verifierId) return summarise(conn, last, [], true);
  const [workplace] = await conn.select().from(workplaces).where(eq(workplaces.id, last.workplaceId));
  return {
    duplicate: true,
    event: {
      id: last.id,
      type: last.eventType as ClockAction,
      at: last.recordedAt.toISOString(),
      reference: last.id.slice(0, 8).toUpperCase(),
      verifier: { id: "", name: "No verifier", type: "none" },
      workplace: { name: workplace.name, timezone: workplace.timezone },
      geoStatus: last.geoStatus,
    },
    flags: [],
  };
}
