import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { attendanceEvents, attendanceEvidence, attendanceFlags, auditLog } from "@/server/db/schema";
import { exceptionClockIn, exceptionClockOut } from "@/server/services/exceptions";
import {
  decideCorrection,
  flagEvent,
  listFlags,
  listLongOpenShifts,
  reconcileLongShifts,
  resolveFlag,
  submitCorrection,
  temporaryVerifierReport,
  viewEvidence,
  withdrawCorrection,
} from "@/server/services/review";
import { endSession, startSession } from "@/server/services/sessions";
import { employeeStatus } from "@/server/services/views";
import { exportMyData, purgeExpiredEvidence } from "@/server/services/privacy";
import { directGrant } from "@/server/services/temp-authority";
import { getAttendanceState } from "@/server/attendance/state";
import {
  at,
  AT_OFFICE,
  ctx,
  hours,
  makeDuty,
  makeManager,
  makeUser,
  makeWorkplace,
  scanAndConfirm,
  scenario,
  T0,
} from "../support/fixtures";

afterAll(() => closeDb());

const days = (n: number) => n * 86400;

describe("exception attendance", () => {
  it("allows an unverified, flagged exception clock-out only when no verifier is active", async () => {
    const { session, lead } = await scenario();
    const employee = await makeUser();
    await scanAndConfirm(employee, session.id, at(60));
    await expect(
      exceptionClockOut(ctx(employee, at(hours(1))), { reason: "Lead left", location: AT_OFFICE }),
    ).rejects.toMatchObject({
      code: "ACTIVE_SESSION_EXISTS",
    });
    await endSession(ctx(lead, at(hours(2))), session.id);
    const status = await employeeStatus(ctx(employee, at(hours(2) + 10)));
    expect(status.exceptionAvailable).toBe(true);
    const res = await exceptionClockOut(ctx(employee, at(hours(3))), {
      reason: "Lead left early",
      location: AT_OFFICE,
    });
    expect(res.event.verificationStatus).toBe("unverified");
    expect(res.flags).toContain("exception_clock_out");
    expect((await getAttendanceState(db, employee.id)).state).toBe("out");
  });

  it("requires a reason", async () => {
    const employee = await makeUser();
    await expect(exceptionClockOut(ctx(employee, at(10)), { reason: "" })).rejects.toMatchObject({ name: "ZodError" });
  });

  it("lets only a Lead on Duty with no other verifier record an exception clock-in", async () => {
    const workplace = await makeWorkplace();
    const manager = await makeManager([workplace.id]);
    const lead = await makeUser({ isLeadEligible: true });
    await makeDuty(lead, workplace.id, manager, T0, at(hours(9)));
    const employee = await makeUser();
    await expect(exceptionClockIn(ctx(employee, at(60)), { reason: "Alone" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const res = await exceptionClockIn(ctx(lead, at(60)), { reason: "First to arrive", location: AT_OFFICE });
    expect(res.flags).toContain("exception_clock_in");

    const lead2 = await makeUser({ isLeadEligible: true });
    await makeDuty(lead2, workplace.id, manager, T0, at(hours(9)));
    await startSession(ctx(lead, at(120)), { workplaceId: workplace.id, location: AT_OFFICE });
    await expect(exceptionClockIn(ctx(lead2, at(130)), { reason: "Alone" })).rejects.toMatchObject({
      code: "ACTIVE_SESSION_EXISTS",
    });
  });

  it("dismissing an exception voids it and records the corrected time", async () => {
    const { session, lead, manager } = await scenario();
    const employee = await makeUser();
    await scanAndConfirm(employee, session.id, at(60));
    await endSession(ctx(lead, at(hours(1))), session.id);
    const res = await exceptionClockOut(ctx(employee, at(hours(8))), { reason: "Forgot to scan", location: AT_OFFICE });
    const [flag] = await db
      .select()
      .from(attendanceFlags)
      .where(and(eq(attendanceFlags.eventId, res.event.id), eq(attendanceFlags.type, "exception_clock_out")));
    const out = await resolveFlag(ctx(manager, at(hours(9))), flag.id, {
      decision: "dismissed",
      reason: "Left at 17:00 per CCTV",
      correctedAt: at(hours(7)),
    });
    expect(out.correctionRequestId).toBeTruthy();
    const events = await db.select().from(attendanceEvents).where(eq(attendanceEvents.employeeId, employee.id));
    expect(events.some((e) => e.eventType === "void" && e.voidsEventId === res.event.id)).toBe(true);
    const replacement = events.find((e) => e.source === "correction" && e.eventType === "clock_out");
    expect(replacement?.effectiveAt.toISOString()).toBe(at(hours(7)).toISOString());
  });
});

describe("flags", () => {
  it("lets a lead flag an event from their session without changing it, and a manager resolve it with a reason", async () => {
    const { session, lead, manager } = await scenario();
    const employee = await makeUser();
    const { event } = await scanAndConfirm(employee, session.id, at(60));
    const flag = await flagEvent(ctx(lead, at(70)), { eventId: event.id, note: "Not physically present" });
    expect(flag).toMatchObject({ type: "lead_flag", origin: "verifier", raisedBy: lead.id, status: "open" });
    const queue = await listFlags(ctx(manager, at(80)), { status: "open" });
    expect(queue.rows.map((r) => r.flag.id)).toContain(flag.id);
    await expect(resolveFlag(ctx(manager, at(90)), flag.id, { decision: "upheld", reason: "" })).rejects.toMatchObject({
      name: "ZodError",
    });
    const res = await resolveFlag(ctx(manager, at(90)), flag.id, { decision: "upheld", reason: "Confirmed with CCTV" });
    expect(res.flag).toMatchObject({
      status: "upheld",
      resolvedBy: manager.id,
      resolutionReason: "Confirmed with CCTV",
    });
    const [unchanged] = await db.select().from(attendanceEvents).where(eq(attendanceEvents.id, event.id));
    expect(unchanged.verificationStatus).toBe("verified");
  });

  it("blocks managers from resolving flags on their own attendance or that they raised", async () => {
    const { session, manager } = await scenario();
    const { event } = await scanAndConfirm(manager, session.id, at(60), { location: null });
    const [gpsFlag] = await db.select().from(attendanceFlags).where(eq(attendanceFlags.eventId, event.id));
    await expect(
      resolveFlag(ctx(manager, at(70)), gpsFlag.id, { decision: "dismissed", reason: "Fine by me" }),
    ).rejects.toMatchObject({
      code: "SELF_APPROVAL",
    });
    const employee = await makeUser();
    const r = await scanAndConfirm(employee, session.id, at(80));
    const raised = await flagEvent(ctx(manager, at(90)), { eventId: r.event.id, note: "Suspicious timing" });
    await expect(
      resolveFlag(ctx(manager, at(100)), raised.id, { decision: "dismissed", reason: "Never mind" }),
    ).rejects.toMatchObject({
      code: "SELF_APPROVAL",
    });
  });

  it("hides informational flags from the default queue", async () => {
    const { workplace, manager, session } = await scenario();
    const helper = await makeUser();
    await scanAndConfirm(helper, session.id, at(30));
    await directGrant(ctx(manager, at(40)), {
      granteeId: helper.id,
      workplaceId: workplace.id,
      durationMinutes: 30,
      reason: "Cover",
    });
    const { session: temp } = await startSession(ctx(helper, at(50)), {
      workplaceId: workplace.id,
      location: AT_OFFICE,
    });
    const employee = await makeUser();
    await scanAndConfirm(employee, temp.id, at(60));
    const open = await listFlags(ctx(manager, at(70)), { status: "open" });
    expect(open.rows.some((r) => r.flag.type === "temp_verifier_event")).toBe(false);
    const all = await listFlags(ctx(manager, at(70)), { status: "open", includeInformational: true });
    expect(all.rows.some((r) => r.flag.type === "temp_verifier_event")).toBe(true);
    const report = await temporaryVerifierReport(ctx(manager, at(80)), { from: T0, to: at(hours(1)) });
    expect(report[0]).toMatchObject({ verifierName: helper.name, approverName: manager.name });
  });
});

describe("corrections", () => {
  it("approving a time change adds a void and a new event and keeps the original", async () => {
    const { session, manager } = await scenario();
    const employee = await makeUser({ homeWorkplaceId: null });
    const { event } = await scanAndConfirm(employee, session.id, at(hours(1)));
    const req = await submitCorrection(ctx(employee, at(hours(2))), {
      kind: "change_time",
      targetEventId: event.id,
      effectiveAt: at(60),
      reason: "Scanned late, arrived at 8:01",
    });
    const res = await decideCorrection(ctx(manager, at(hours(3))), req.id, {
      decision: "approve",
      reason: "Confirmed with guard log",
    });
    expect(res.events.map((e) => e.eventType).sort()).toEqual(["clock_in", "void"]);
    const all = await db.select().from(attendanceEvents).where(eq(attendanceEvents.employeeId, employee.id));
    expect(all.find((e) => e.id === event.id)).toBeTruthy();
    const state = await getAttendanceState(db, employee.id);
    expect(state.openClockIn?.effectiveAt.toISOString()).toBe(at(60).toISOString());
    expect(state.openClockIn?.verificationStatus).toBe("manager_corrected");
  });

  it("refuses an approval that would break the in/out sequence and leaves it pending", async () => {
    const { session, manager, workplace } = await scenario();
    const employee = await makeUser();
    await scanAndConfirm(employee, session.id, at(60));
    const req = await submitCorrection(ctx(employee, at(hours(1))), {
      kind: "add_missing",
      eventType: "clock_in",
      effectiveAt: at(30),
      workplaceId: workplace.id,
      reason: "Duplicate clock in",
    });
    await expect(
      decideCorrection(ctx(manager, at(hours(2))), req.id, { decision: "approve", reason: "Approve" }),
    ).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
  });

  it("forbids managers deciding their own correction; same-team managers can", async () => {
    const { session, manager, workplace } = await scenario();
    const peer = await makeManager([workplace.id]);
    await scanAndConfirm(manager, session.id, at(60));
    const req = await submitCorrection(ctx(manager, at(hours(9))), {
      kind: "add_missing",
      eventType: "clock_out",
      effectiveAt: at(hours(8)),
      workplaceId: workplace.id,
      reason: "Forgot to clock out",
    });
    await expect(
      decideCorrection(ctx(manager, at(hours(10))), req.id, { decision: "approve", reason: "Mine" }),
    ).rejects.toMatchObject({
      code: "SELF_APPROVAL",
    });
    const ok = await decideCorrection(ctx(peer, at(hours(10))), req.id, { decision: "approve", reason: "Confirmed" });
    expect(ok.request).toMatchObject({ status: "approved", reviewedBy: peer.id, decisionReason: "Confirmed" });
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, req.id));
    expect(audits.map((a) => a.action)).toEqual(expect.arrayContaining(["correction.submit", "correction.approve"]));
  });

  it("lets employees withdraw pending requests only", async () => {
    const { workplace } = await scenario();
    const employee = await makeUser();
    const req = await submitCorrection(ctx(employee, at(100)), {
      kind: "add_missing",
      eventType: "clock_in",
      effectiveAt: at(50),
      workplaceId: workplace.id,
      reason: "Phone died",
    });
    await withdrawCorrection(ctx(employee, at(110)), req.id);
    await expect(withdrawCorrection(ctx(employee, at(120)), req.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});

describe("long open shifts", () => {
  it("lists shifts open past 16 hours and flags each once without altering them", async () => {
    const { session, manager } = await scenario();
    const employee = await makeUser();
    const { event } = await scanAndConfirm(employee, session.id, at(60));
    const list = await listLongOpenShifts(ctx(manager, at(hours(17))));
    expect(list.map((r) => r.employee_id)).toContain(employee.id);
    await reconcileLongShifts(at(hours(17)));
    await reconcileLongShifts(at(hours(18)));
    const flags = await db
      .select()
      .from(attendanceFlags)
      .where(and(eq(attendanceFlags.eventId, event.id), eq(attendanceFlags.type, "long_shift")));
    expect(flags).toHaveLength(1);
    expect((await getAttendanceState(db, employee.id)).state).toBe("in");
    const status = await employeeStatus(ctx(employee, at(hours(17))));
    expect(status.longShift).toBe(true);
  });
});

describe("privacy", () => {
  it("purges evidence after 90 days, holds evidence under open review, and never touches events", async () => {
    // Runs 400 days before the other tests so its purge window never reaches their evidence.
    const base = new Date(T0.getTime() - days(400) * 1000);
    const past = (s: number) => new Date(base.getTime() + s * 1000);
    const { session, lead } = await scenario(base);
    const quiet = await makeUser();
    const flagged = await makeUser();
    const a = await scanAndConfirm(quiet, session.id, past(60));
    const b = await scanAndConfirm(flagged, session.id, past(70));
    await flagEvent(ctx(lead, past(80)), { eventId: b.event.id, note: "Check this one" });

    await purgeExpiredEvidence(past(days(91)));
    const [ea] = await db.select().from(attendanceEvidence).where(eq(attendanceEvidence.eventId, a.event.id));
    const [eb] = await db.select().from(attendanceEvidence).where(eq(attendanceEvidence.eventId, b.event.id));
    expect(ea).toMatchObject({ latitude: null, longitude: null, ip: null, userAgent: null, deviceId: null });
    expect(ea.purgedAt).not.toBeNull();
    expect(eb.latitude).not.toBeNull();
    const [event] = await db.select().from(attendanceEvents).where(eq(attendanceEvents.id, a.event.id));
    expect(event.geoStatus).toBe("inside");
  });

  it("audits manager evidence views and blocks verifiers", async () => {
    const { session, manager, lead } = await scenario();
    const employee = await makeUser();
    const { event } = await scanAndConfirm(employee, session.id, at(60));
    const ev = await viewEvidence(ctx(manager, at(70)), event.id);
    expect(ev.latitude).toBeCloseTo(AT_OFFICE.lat);
    const audits = await db
      .select()
      .from(auditLog)
      .where(and(eq(auditLog.entityId, event.id), eq(auditLog.action, "evidence.view")));
    expect(audits).toHaveLength(1);
    await expect(viewEvidence(ctx(lead, at(70)), event.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(viewEvidence(ctx(employee, at(70)), event.id)).resolves.toHaveProperty("latitude");
  });

  it("exports only the employee's own data", async () => {
    const { session } = await scenario();
    const me = await makeUser();
    const other = await makeUser();
    await scanAndConfirm(me, session.id, at(60));
    await scanAndConfirm(other, session.id, at(60));
    const data = await exportMyData(ctx(me, at(100)));
    expect(data.profile.id).toBe(me.id);
    expect(data.attendance).toHaveLength(1);
    expect(JSON.stringify(data)).not.toContain(other.id);
  });
});
