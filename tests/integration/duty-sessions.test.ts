import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { attendanceFlags, auditLog } from "@/server/db/schema";
import { cancelDutyAssignment, createDutyAssignment } from "@/server/services/duty";
import { startSession } from "@/server/services/sessions";
import {
  at,
  AT_OFFICE,
  ctx,
  FAR_AWAY,
  hours,
  makeDuty,
  makeManager,
  makeUser,
  makeWorkplace,
  minutes,
  scanAndConfirm,
  T0,
} from "../support/fixtures";

afterAll(() => closeDb());

async function setup() {
  const workplace = await makeWorkplace();
  const manager = await makeManager([workplace.id]);
  const lead = await makeUser({ isLeadEligible: true });
  return { workplace, manager, lead };
}

describe("duty assignments", () => {
  it("creates and audits a valid duty", async () => {
    const { workplace, manager, lead } = await setup();
    const duty = await makeDuty(lead, workplace.id, manager, at(hours(1)), at(hours(9)));
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, duty.id));
    expect(audits[0].action).toBe("duty.create");
  });

  it("rejects end before start, non-eligible leads and out-of-scope managers", async () => {
    const { workplace, manager, lead } = await setup();
    await expect(
      createDutyAssignment(ctx(manager, T0), {
        leadId: lead.id,
        workplaceId: workplace.id,
        startsAt: at(100),
        endsAt: at(50),
      }),
    ).rejects.toMatchObject({ name: "ZodError" });
    const plain = await makeUser();
    await expect(
      createDutyAssignment(ctx(manager, T0), {
        leadId: plain.id,
        workplaceId: workplace.id,
        startsAt: at(0),
        endsAt: at(100),
      }),
    ).rejects.toMatchObject({ code: "NOT_ELIGIBLE" });
    const other = await makeManager([]);
    await expect(
      createDutyAssignment(ctx(other, T0), {
        leadId: lead.id,
        workplaceId: workplace.id,
        startsAt: at(0),
        endsAt: at(100),
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("requires a reason for exception duty", async () => {
    const { workplace, manager, lead } = await setup();
    await expect(
      createDutyAssignment(ctx(manager, T0), {
        leadId: lead.id,
        workplaceId: workplace.id,
        startsAt: at(0),
        endsAt: at(100),
        isException: true,
      }),
    ).rejects.toMatchObject({ name: "ZodError" });
  });
});

describe("starting sessions", () => {
  it("allows a start within the 15-minute grace and refuses earlier", async () => {
    const { workplace, manager, lead } = await setup();
    await makeDuty(lead, workplace.id, manager, at(hours(1)), at(hours(9)));
    await expect(
      startSession(ctx(lead, at(hours(1) - minutes(20))), { workplaceId: workplace.id, location: AT_OFFICE }),
    ).rejects.toMatchObject({ code: "OUTSIDE_DUTY_WINDOW" });
    const { session } = await startSession(ctx(lead, at(hours(1) - minutes(10))), {
      workplaceId: workplace.id,
      location: AT_OFFICE,
    });
    expect(session.authorityType).toBe("duty");
  });

  it("refuses a second active session and a lead with no duty", async () => {
    const { workplace, manager, lead } = await setup();
    await makeDuty(lead, workplace.id, manager, T0, at(hours(9)));
    await startSession(ctx(lead, at(10)), { workplaceId: workplace.id, location: AT_OFFICE });
    await expect(
      startSession(ctx(lead, at(20)), { workplaceId: workplace.id, location: AT_OFFICE }),
    ).rejects.toMatchObject({
      code: "ACTIVE_SESSION_EXISTS",
    });
    const idle = await makeUser({ isLeadEligible: true });
    await expect(startSession(ctx(idle, at(20)), { workplaceId: workplace.id })).rejects.toMatchObject({
      code: "OUTSIDE_DUTY_WINDOW",
    });
  });

  it("closes a stale session when its duty ended, allowing a new one", async () => {
    const { workplace, manager, lead } = await setup();
    await makeDuty(lead, workplace.id, manager, T0, at(hours(1)));
    await startSession(ctx(lead, at(10)), { workplaceId: workplace.id, location: AT_OFFICE });
    await makeDuty(lead, workplace.id, manager, at(hours(2)), at(hours(3)));
    const { session } = await startSession(ctx(lead, at(hours(2))), { workplaceId: workplace.id, location: AT_OFFICE });
    expect(session.endedAt).toBeNull();
  });

  it("gives no authority from a cancelled duty", async () => {
    const { workplace, manager, lead } = await setup();
    const duty = await makeDuty(lead, workplace.id, manager, T0, at(hours(9)));
    await cancelDutyAssignment(ctx(manager, at(5)), duty.id, "Sick leave");
    await expect(startSession(ctx(lead, at(10)), { workplaceId: workplace.id })).rejects.toMatchObject({
      code: "OUTSIDE_DUTY_WINDOW",
    });
  });

  it("flags a verifier outside the geofence without blocking", async () => {
    const { workplace, manager, lead } = await setup();
    await makeDuty(lead, workplace.id, manager, T0, at(hours(9)));
    const { session, flags } = await startSession(ctx(lead, at(10)), { workplaceId: workplace.id, location: FAR_AWAY });
    expect(flags).toEqual(["verifier_outside_geofence"]);
    const rows = await db.select().from(attendanceFlags).where(eq(attendanceFlags.sessionId, session.id));
    expect(rows[0].type).toBe("verifier_outside_geofence");
  });

  it("caps manager sessions at 12 hours", async () => {
    const { workplace, manager } = await setup();
    const { session } = await startSession(ctx(manager, at(10)), { workplaceId: workplace.id, location: AT_OFFICE });
    expect(session.authorityType).toBe("manager");
    expect(session.authorityEndsAt.getTime() - at(10).getTime()).toBe(hours(12) * 1000);
  });

  it("labels events under exception duty and flags them", async () => {
    const { workplace, manager, lead } = await setup();
    await makeDuty(lead, workplace.id, manager, T0, at(hours(4)), true);
    const { session } = await startSession(ctx(lead, at(10)), { workplaceId: workplace.id, location: AT_OFFICE });
    const employee = await makeUser();
    const res = await scanAndConfirm(employee, session.id, at(60));
    expect(res.event.verifier.type).toBe("duty_exception");
    expect(res.flags).toContain("exception_duty");
  });
});
