import { afterAll, describe, expect, it } from "vitest";
import { closeDb } from "@/server/db";
import { listDutyAssignments } from "@/server/services/duty";
import {
  decideCorrection,
  listCorrections,
  listFlags,
  listLongOpenShifts,
  resolveFlag,
  submitCorrection,
  temporaryVerifierReport,
  viewEvidence,
} from "@/server/services/review";
import { listActiveGrants, listPendingRequests, requestGrant } from "@/server/services/temp-authority";
import { at, ctx, hours, makeAdmin, makeManager, makeUser, scanAndConfirm, scenario, T0 } from "../support/fixtures";

afterAll(() => closeDb());

describe("administrator oversight", () => {
  it("sees every workplace's queues and reports without being assigned to any", async () => {
    const { workplace, session } = await scenario();
    const admin = await makeAdmin();
    const outsider = await makeManager([]);
    const employee = await makeUser();
    const { event } = await scanAndConfirm(employee, session.id, at(60), { location: null });
    const correction = await submitCorrection(ctx(employee, at(90)), {
      kind: "change_time",
      targetEventId: event.id,
      effectiveAt: at(30),
      reason: "Arrived earlier",
    });
    await requestGrant(ctx(employee, at(100)), { workplaceId: workplace.id, reason: "Lead leaving early" });

    const c = ctx(admin, at(hours(17)));
    expect(
      (await listFlags(c, { status: "open", q: employee.name })).rows.some((r) => r.flag.eventId === event.id),
    ).toBe(true);
    expect((await listCorrections(c, "pending")).some((r) => r.request.id === correction.id)).toBe(true);
    expect((await listLongOpenShifts(c)).some((r) => r.employee_id === employee.id)).toBe(true);
    expect(
      (await listDutyAssignments(c, { from: T0, to: at(hours(10)) })).some((d) => d.workplaceId === workplace.id),
    ).toBe(true);
    expect((await listPendingRequests(ctx(admin, at(110)))).some((r) => r.grant.granteeId === employee.id)).toBe(true);
    expect(Array.isArray(await listActiveGrants(c))).toBe(true);
    expect(Array.isArray(await temporaryVerifierReport(c, { from: T0, to: at(hours(1)) }))).toBe(true);

    // A manager with no workplaces still sees nothing.
    expect((await listFlags(ctx(outsider, at(120)), { status: "open" })).rows).toHaveLength(0);
  });

  it("still cannot decide anything or open evidence", async () => {
    const { session } = await scenario();
    const admin = await makeAdmin();
    const employee = await makeUser();
    const { event } = await scanAndConfirm(employee, session.id, at(60), { location: null });
    const [flag] = (await listFlags(ctx(admin, at(70)), { status: "open", q: employee.name })).rows.filter(
      (r) => r.flag.eventId === event.id,
    );
    const correction = await submitCorrection(ctx(employee, at(80)), {
      kind: "change_time",
      targetEventId: event.id,
      effectiveAt: at(30),
      reason: "Arrived earlier",
    });
    await expect(
      resolveFlag(ctx(admin, at(90)), flag.flag.id, { decision: "dismissed", reason: "Looks fine" }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(
      decideCorrection(ctx(admin, at(90)), correction.id, { decision: "approve", reason: "Looks fine" }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    await expect(viewEvidence(ctx(admin, at(90)), event.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });
});
