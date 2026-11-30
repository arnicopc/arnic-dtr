import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { attendanceEvents, auditLog } from "@/server/db/schema";
import { confirmAttendance, scanToken } from "@/server/services/attendance";
import { issueQrToken, startSession } from "@/server/services/sessions";
import {
  decideGrant,
  directGrant,
  listActiveGrants,
  listPendingRequests,
  requestGrant,
  revokeGrant,
} from "@/server/services/temp-authority";
import { resolveFlag } from "@/server/services/review";
import { sessionRoster } from "@/server/services/views";
import {
  at,
  AT_OFFICE,
  ctx,
  makeManager,
  makeUser,
  minutes,
  scanAndConfirm,
  scenario,
  tokenFor,
} from "../support/fixtures";

afterAll(() => closeDb());

/** Scenario plus a helper who is clocked in on site. */
async function withHelper() {
  const s = await scenario();
  const helper = await makeUser({ name: "Helper" });
  await scanAndConfirm(helper, s.session.id, at(30));
  return { ...s, helper };
}

describe("requesting temporary authority", () => {
  it("lets an eligible, clocked-in employee request and shows it to the on-duty lead", async () => {
    const { workplace, lead, helper } = await withHelper();
    const req = await requestGrant(ctx(helper, at(100)), { workplaceId: workplace.id, reason: "Lead leaving early" });
    expect(req.status).toBe("pending");
    const pending = await listPendingRequests(ctx(lead, at(110)));
    expect(pending.map((p) => p.grant.id)).toContain(req.id);
  });

  it("refuses employees who are not clocked in or not eligible, and duplicate requests", async () => {
    const { workplace, helper } = await withHelper();
    const absent = await makeUser();
    await expect(
      requestGrant(ctx(absent, at(100)), { workplaceId: workplace.id, reason: "Cover" }),
    ).rejects.toMatchObject({
      code: "NOT_ELIGIBLE",
    });
    const ineligible = await makeUser({ tempVerifierEligible: false });
    await expect(
      requestGrant(ctx(ineligible, at(100)), { workplaceId: workplace.id, reason: "Cover" }),
    ).rejects.toMatchObject({
      code: "NOT_ELIGIBLE",
    });
    await requestGrant(ctx(helper, at(100)), { workplaceId: workplace.id, reason: "Cover" });
    await expect(
      requestGrant(ctx(helper, at(101)), { workplaceId: workplace.id, reason: "Again" }),
    ).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
  });
});

describe("approving and granting", () => {
  it("the on-duty lead approves for the default 30 minutes and becomes the original lead", async () => {
    const { workplace, lead, helper } = await withHelper();
    const req = await requestGrant(ctx(helper, at(100)), { workplaceId: workplace.id, reason: "Cover" });
    const grant = await decideGrant(ctx(lead, at(200)), req.id, { decision: "approve", durationMinutes: 240 });
    expect(grant).toMatchObject({
      status: "approved",
      decidedBy: lead.id,
      decidedByRole: "duty_lead",
      originalLeadId: lead.id,
    });
    expect((grant.validUntil!.getTime() - grant.validFrom!.getTime()) / 60000).toBe(30);
  });

  it("blocks self-approval, off-duty leads and temporary verifiers from deciding", async () => {
    const { workplace, session, helper, manager } = await withHelper();
    const offDuty = await makeUser({ isLeadEligible: true });
    const req = await requestGrant(ctx(helper, at(100)), { workplaceId: workplace.id, reason: "Cover" });
    await expect(decideGrant(ctx(helper, at(150)), req.id, { decision: "approve" })).rejects.toMatchObject({
      code: "SELF_APPROVAL",
    });
    await expect(decideGrant(ctx(offDuty, at(150)), req.id, { decision: "approve" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });

    const second = await makeUser();
    await scanAndConfirm(second, session.id, at(160));
    const req2 = await requestGrant(ctx(second, at(170)), { workplaceId: workplace.id, reason: "Cover" });
    await decideGrant(ctx(manager, at(180)), req.id, { decision: "approve" });
    await expect(decideGrant(ctx(helper, at(190)), req2.id, { decision: "approve" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("lets a manager grant directly up to the maximum, never to themselves", async () => {
    const { workplace, manager, helper } = await withHelper();
    await expect(
      directGrant(ctx(manager, at(100)), {
        granteeId: helper.id,
        workplaceId: workplace.id,
        durationMinutes: 300,
        reason: "Cover",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const g = await directGrant(ctx(manager, at(100)), {
      granteeId: helper.id,
      workplaceId: workplace.id,
      durationMinutes: 120,
      reason: "Cover",
    });
    expect(g.requestedAt).toBeNull();
    expect((g.validUntil!.getTime() - g.validFrom!.getTime()) / 60000).toBe(120);
    await expect(
      directGrant(ctx(manager, at(100)), {
        granteeId: manager.id,
        workplaceId: workplace.id,
        durationMinutes: 30,
        reason: "Self grant",
      }),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL" });
  });

  it("rejection requires a reason", async () => {
    const { workplace, lead, helper } = await withHelper();
    const req = await requestGrant(ctx(helper, at(100)), { workplaceId: workplace.id, reason: "Cover" });
    await expect(decideGrant(ctx(lead, at(150)), req.id, { decision: "reject", reason: "" })).rejects.toMatchObject({
      name: "ZodError",
    });
    const row = await decideGrant(ctx(lead, at(150)), req.id, { decision: "reject", reason: "Not needed" });
    expect(row.status).toBe("rejected");
  });
});

describe("using temporary authority", () => {
  async function activeTemp() {
    const s = await withHelper();
    const req = await requestGrant(ctx(s.helper, at(100)), { workplaceId: s.workplace.id, reason: "Lead leaving" });
    const grant = await decideGrant(ctx(s.lead, at(200)), req.id, { decision: "approve" });
    const { session } = await startSession(ctx(s.helper, at(210)), {
      workplaceId: s.workplace.id,
      location: AT_OFFICE,
    });
    return { ...s, grant, tempSession: session };
  }

  it("records every required field on temporarily verified events, unchanged by later revocation", async () => {
    const { tempSession, grant, lead, helper, manager } = await activeTemp();
    expect(tempSession.authorityType).toBe("temporary");
    const employee = await makeUser();
    const res = await scanAndConfirm(employee, tempSession.id, at(300));
    expect(res.flags).toContain("temp_verifier_event");
    await revokeGrant(ctx(manager, at(400)), grant.id, { reason: "Lead returned" });
    const [event] = await db.select().from(attendanceEvents).where(eq(attendanceEvents.id, res.event.id));
    expect(event).toMatchObject({
      employeeId: employee.id,
      verifierId: helper.id,
      verifierType: "temporary",
      originalLeadId: lead.id,
      authorisedById: lead.id,
      tempGrantId: grant.id,
      sessionId: tempSession.id,
      recordedAt: at(300),
    });
    expect(event.authorityStartsAt).toEqual(grant.validFrom);
    expect(event.authorityEndsAt).toEqual(grant.validUntil);
  });

  it("accepts a confirmation one second before expiry and rejects a scan one second after", async () => {
    const { tempSession, grant } = await activeTemp();
    const end = grant.validUntil!.getTime();
    const a = await makeUser();
    const b = await makeUser();
    const justBefore = new Date(end - 1000);
    const scan = await scanToken(ctx(a, new Date(end - 5000)), {
      token: tokenFor(tempSession.id, new Date(end - 5000)),
    });
    await expect(
      confirmAttendance(ctx(a, justBefore), { nonce: scan.nonce, action: "clock_in", location: AT_OFFICE }),
    ).resolves.toHaveProperty("event");
    const justAfter = new Date(end + 1000);
    await expect(scanToken(ctx(b, justAfter), { token: tokenFor(tempSession.id, justAfter) })).rejects.toMatchObject({
      code: "AUTHORITY_EXPIRED",
    });
  });

  it("stops tokens immediately on revocation and audits it", async () => {
    const { tempSession, grant, manager, helper } = await activeTemp();
    await revokeGrant(ctx(manager, at(300)), grant.id, { reason: "No longer needed" });
    await expect(issueQrToken(ctx(helper, at(301)), tempSession.id)).rejects.toMatchObject({
      code: "SESSION_INACTIVE",
    });
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, grant.id));
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(["temp_authority.request", "temp_authority.approve", "temp_authority.revoke"]),
    );
  });

  it("refuses to verify a Lead on Duty", async () => {
    const { tempSession, lead } = await activeTemp();
    await expect(scanToken(ctx(lead, at(300)), { token: tokenFor(tempSession.id, at(300)) })).rejects.toMatchObject({
      code: "POLICY_DENIED",
    });
  });

  it("does not let a temporary verifier resolve flags", async () => {
    const { tempSession, helper } = await activeTemp();
    const employee = await makeUser();
    const res = await scanAndConfirm(employee, tempSession.id, at(300), { location: null });
    const [flag] = await db.query.attendanceFlags.findMany({ where: (f, { eq }) => eq(f.eventId, res.event.id) });
    await expect(
      resolveFlag(ctx(helper, at(400)), flag.id, { decision: "dismissed", reason: "Looks fine" }),
    ).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });

  it("lets the on-duty lead see active temporary verifiers and their rosters", async () => {
    const { tempSession, lead, grant } = await activeTemp();
    const employee = await makeUser({ name: "Verified By Temp" });
    await scanAndConfirm(employee, tempSession.id, at(300));
    const active = await listActiveGrants(ctx(lead, at(310)));
    expect(active.map((a) => a.grant.id)).toContain(grant.id);
    const roster = await sessionRoster(ctx(lead, at(320)), tempSession.id);
    expect(roster.events[0].employee.name).toBe("Verified By Temp");
  });

  it("expires automatically without any background job", async () => {
    const { tempSession, helper, grant } = await activeTemp();
    const after = new Date(grant.validUntil!.getTime() + minutes(1) * 1000);
    await expect(issueQrToken(ctx(helper, after), tempSession.id)).rejects.toMatchObject({ code: "AUTHORITY_EXPIRED" });
  });
});

describe("manager scope", () => {
  it("out-of-scope managers cannot decide", async () => {
    const { workplace, helper } = await withHelper();
    const other = await makeManager([]);
    const req = await requestGrant(ctx(helper, at(100)), { workplaceId: workplace.id, reason: "Cover" });
    await expect(decideGrant(ctx(other, at(150)), req.id, { decision: "approve" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
