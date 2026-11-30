import { eq } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { attendanceEvents, workplaces, type AttendanceEvent } from "../db/schema";
import { activeDutiesFor, activeSessionsAt } from "../authority";
import { dbNow, secondsBetween } from "../clock";
import { resolveDevice } from "../devices";
import { fail } from "../errors";
import { raiseFlag, type FlagType } from "../flags";
import { getSettings, type Settings } from "../settings";
import { lockEmployee } from "../tx";
import { evaluateGeofence } from "@/lib/geo";
import { getAttendanceState, loadEmployeeEvents, stateFromEvents } from "../attendance/state";
import { flagLongShift, recordEvidenceAndSignals } from "./attendance";
import { locationSchema } from "./sessions";
import type { ServiceCtx } from "./context";

export const exceptionSchema = z.object({
  reason: z.string().trim().min(3, "Please give a reason.").max(500),
  location: locationSchema,
});

async function otherActiveSessions(conn: DbOrTx, workplaceId: string, actorId: string, now: Date, s: Settings) {
  const sessions = await activeSessionsAt(conn, workplaceId, now, s);
  return sessions.filter((x) => x.verifierId !== actorId);
}

export type ExceptionAvailability = {
  exceptionAvailable: boolean;
  exceptionClockInAvailable: boolean;
  exceptionWorkplaceId: string | null;
};

export async function exceptionAvailability(
  conn: DbOrTx,
  actor: { id: string; isLeadEligible: boolean },
  now: Date,
  s: Settings,
): Promise<ExceptionAvailability> {
  const state = await getAttendanceState(conn, actor.id);
  if (state.state === "in") {
    const workplaceId = state.openClockIn!.workplaceId;
    const others = await otherActiveSessions(conn, workplaceId, actor.id, now, s);
    return {
      exceptionAvailable: others.length === 0,
      exceptionClockInAvailable: false,
      exceptionWorkplaceId: workplaceId,
    };
  }
  if (!actor.isLeadEligible)
    return {
      exceptionAvailable: false,
      exceptionClockInAvailable: false,
      exceptionWorkplaceId: null,
    };
  const [duty] = await activeDutiesFor(conn, { leadId: actor.id }, now, s.duty_grace_min);
  if (!duty)
    return {
      exceptionAvailable: false,
      exceptionClockInAvailable: false,
      exceptionWorkplaceId: null,
    };
  const others = await otherActiveSessions(conn, duty.workplaceId, actor.id, now, s);
  return {
    exceptionAvailable: false,
    exceptionClockInAvailable: others.length === 0,
    exceptionWorkplaceId: duty.workplaceId,
  };
}

async function insertException(
  ctx: ServiceCtx,
  action: "clock_in" | "clock_out",
  input: z.output<typeof exceptionSchema>,
  resolveWorkplace: (
    state: ReturnType<typeof stateFromEvents>,
    now: Date,
    s: Settings,
    conn: DbOrTx,
  ) => Promise<string>,
) {
  return db.transaction(async (tx) => {
    await lockEmployee(tx, ctx.actor.id);
    const now = ctx.now ?? (await dbNow(tx));
    const s = await getSettings(tx);
    const state = stateFromEvents(await loadEmployeeEvents(tx, ctx.actor.id));
    const workplaceId = await resolveWorkplace(state, now, s, tx);
    const [workplace] = await tx.select().from(workplaces).where(eq(workplaces.id, workplaceId));
    const geo = evaluateGeofence(input.location ?? null, workplace);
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
        workplaceId,
        eventType: action,
        effectiveAt: now,
        recordedAt: now,
        source: "exception",
        verificationStatus: "unverified",
        geoStatus: geo.status,
        distanceBand: geo.band,
        exceptionReason: input.reason,
        createdBy: ctx.actor.id,
      })
      .returning();

    const flags: FlagType[] = await recordEvidenceAndSignals(
      tx,
      ctx,
      event,
      { location: input.location, workplace },
      now,
      device,
    );
    const type = action === "clock_out" ? "exception_clock_out" : "exception_clock_in";
    await raiseFlag(tx, {
      employeeId: ctx.actor.id,
      workplaceId,
      eventId: event.id,
      type,
      now,
      note: input.reason,
    });
    flags.push(type);

    if (action === "clock_out" && state.openClockIn) {
      const hours = secondsBetween(state.openClockIn.effectiveAt, now) / 3600;
      if (hours > s.max_open_shift_h) {
        await flagLongShift(tx, state.openClockIn, now, `Shift lasted ${hours.toFixed(1)} hours.`);
        flags.push("long_shift");
      }
    }
    return { event: summarise(event, workplace), flags, flagged: true };
  });
}

function summarise(event: AttendanceEvent, workplace: { name: string; timezone: string }) {
  return {
    id: event.id,
    type: event.eventType,
    at: event.recordedAt.toISOString(),
    reference: event.id.slice(0, 8).toUpperCase(),
    verificationStatus: event.verificationStatus,
    geoStatus: event.geoStatus,
    workplace: { name: workplace.name, timezone: workplace.timezone },
  };
}

export async function exceptionClockOut(ctx: ServiceCtx, input: z.input<typeof exceptionSchema>) {
  const data = exceptionSchema.parse(input);
  return insertException(ctx, "clock_out", data, async (state, now, s, conn) => {
    if (state.state !== "in" || !state.openClockIn) fail("INVALID_STATE", "You are not clocked in.");
    const workplaceId = state.openClockIn.workplaceId;
    if ((await otherActiveSessions(conn, workplaceId, ctx.actor.id, now, s)).length > 0) {
      fail("ACTIVE_SESSION_EXISTS", "A verifier is active at your workplace. Please scan their QR code instead.");
    }
    return workplaceId;
  });
}

export async function exceptionClockIn(ctx: ServiceCtx, input: z.input<typeof exceptionSchema>) {
  const data = exceptionSchema.parse(input);
  return insertException(ctx, "clock_in", data, async (state, now, s, conn) => {
    if (!ctx.actor.isLeadEligible) fail("FORBIDDEN", "Only a Lead on Duty can record an exception clock-in.");
    const [duty] = await activeDutiesFor(conn, { leadId: ctx.actor.id }, now, s.duty_grace_min);
    if (!duty) fail("FORBIDDEN", "Only a Lead on Duty can record an exception clock-in.");
    if (state.state === "in") fail("INVALID_STATE", "You are already clocked in.");
    if ((await otherActiveSessions(conn, duty.workplaceId, ctx.actor.id, now, s)).length > 0) {
      fail("ACTIVE_SESSION_EXISTS", "Another verifier is active here. Ask them to verify your clock-in.");
    }
    return duty.workplaceId;
  });
}
