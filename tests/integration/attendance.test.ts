import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { attendanceEvents, attendanceFlags, scanAttempts } from "@/server/db/schema";
import { confirmAttendance, scanToken } from "@/server/services/attendance";
import { endSession, issueQrToken, startSession } from "@/server/services/sessions";
import { sessionRoster } from "@/server/services/views";
import {
  at,
  AT_OFFICE,
  ctx,
  FAR_AWAY,
  hours,
  makeDuty,
  makeUser,
  scanAndConfirm,
  scenario,
  tokenFor,
} from "../support/fixtures";

afterAll(() => closeDb());

const flagsFor = (eventId: string) =>
  db.select({ type: attendanceFlags.type }).from(attendanceFlags).where(eq(attendanceFlags.eventId, eventId));

describe("scan and confirm", () => {
  it("records a verified clock-in at server time with the full authority snapshot", async () => {
    const { session, lead, duty, manager } = await scenario();
    const employee = await makeUser();
    const result = await scanAndConfirm(employee, session.id, at(60));
    expect(result.duplicate).toBe(false);
    expect(result.event.type).toBe("clock_in");
    expect(result.event.at).toBe(at(60).toISOString());
    const [event] = await db.select().from(attendanceEvents).where(eq(attendanceEvents.id, result.event.id));
    expect(event).toMatchObject({
      employeeId: employee.id,
      verifierId: lead.id,
      verifierType: "duty_lead",
      authorisedById: manager.id,
      sessionId: session.id,
      verificationStatus: "verified",
      geoStatus: "inside",
    });
    expect(event.authorityEndsAt?.toISOString()).toBe(duty.endsAt.toISOString());
  });

  it("ignores the client clock: the event time is the server time", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    const res = await scanAndConfirm(employee, session.id, at(120));
    expect(res.event.at).toBe(at(120).toISOString());
  });

  it("accepts the previous window during the overlap and rejects it after", async () => {
    const { session } = await scenario();
    const a = await makeUser();
    const b = await makeUser();
    const windowStart = Math.floor(at(300).getTime() / 30000) * 30000;
    const oldToken = tokenFor(session.id, new Date(windowStart - 5000));
    await expect(scanToken(ctx(a, new Date(windowStart + 8000)), { token: oldToken })).resolves.toHaveProperty("nonce");
    await expect(scanToken(ctx(b, new Date(windowStart + 12000)), { token: oldToken })).rejects.toMatchObject({
      code: "QR_EXPIRED",
    });
  });

  it("rejects a tampered token and logs the attempt", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    const token = tokenFor(session.id, at(60)).slice(0, -3) + "AAA";
    await expect(scanToken(ctx(employee, at(60)), { token })).rejects.toMatchObject({ code: "QR_INVALID" });
    const attempts = await db.select().from(scanAttempts).where(eq(scanAttempts.employeeId, employee.id));
    expect(attempts.map((a) => a.result)).toEqual(["invalid_signature"]);
  });

  it("rejects self-verification", async () => {
    const { session, lead } = await scenario();
    await expect(scanToken(ctx(lead, at(60)), { token: tokenFor(session.id, at(60)) })).rejects.toMatchObject({
      code: "SELF_VERIFY",
    });
  });

  it("rejects scans after the session ends", async () => {
    const { session, lead } = await scenario();
    await endSession(ctx(lead, at(100)), session.id);
    const employee = await makeUser();
    await expect(scanToken(ctx(employee, at(110)), { token: tokenFor(session.id, at(110)) })).rejects.toMatchObject({
      code: "SESSION_INACTIVE",
    });
  });

  it("creates exactly one event from 20 concurrent confirmations", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    const c = ctx(employee, at(60));
    const scans = await Promise.all(
      Array.from({ length: 20 }, () => scanToken(c, { token: tokenFor(session.id, at(60)) }).catch(() => null)),
    );
    const nonces = scans.filter(Boolean).map((s) => s!.nonce);
    expect(nonces.length).toBeGreaterThan(5);
    const results = await Promise.allSettled(
      nonces.map((nonce) => confirmAttendance(c, { nonce, action: "clock_in", location: AT_OFFICE })),
    );
    const events = await db.select().from(attendanceEvents).where(eq(attendanceEvents.employeeId, employee.id));
    expect(events).toHaveLength(1);
    expect(results.filter((r) => r.status === "fulfilled" && !r.value.duplicate)).toHaveLength(1);
  });

  it("treats a reused nonce as idempotent and refuses another user's nonce", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    const other = await makeUser();
    const scan = await scanToken(ctx(employee, at(60)), { token: tokenFor(session.id, at(60)) });
    const first = await confirmAttendance(ctx(employee, at(61)), {
      nonce: scan.nonce,
      action: "clock_in",
      location: AT_OFFICE,
    });
    const again = await confirmAttendance(ctx(employee, at(62)), {
      nonce: scan.nonce,
      action: "clock_in",
      location: AT_OFFICE,
    });
    expect(again).toMatchObject({ duplicate: true, event: { id: first.event.id } });
    await expect(
      confirmAttendance(ctx(other, at(62)), { nonce: scan.nonce, action: "clock_in", location: AT_OFFICE }),
    ).rejects.toMatchObject({ code: "NONCE_INVALID" });
  });

  it("rejects an expired nonce", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    const scan = await scanToken(ctx(employee, at(60)), { token: tokenFor(session.id, at(60)) });
    await expect(
      confirmAttendance(ctx(employee, at(60 + 91)), { nonce: scan.nonce, action: "clock_in", location: AT_OFFICE }),
    ).rejects.toMatchObject({ code: "NONCE_INVALID" });
  });

  it("enforces clock-in/clock-out state", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    await expect(scanAndConfirm(employee, session.id, at(60), { action: "clock_out" })).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
    await scanAndConfirm(employee, session.id, at(70));
    await expect(scanAndConfirm(employee, session.id, at(70 + 600), { action: "clock_in" })).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
  });

  it("returns the existing event for a repeated action within the cooldown, and behaves normally after", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    const first = await scanAndConfirm(employee, session.id, at(60));
    const dup = await scanAndConfirm(employee, session.id, at(60 + 119), { action: "clock_in" });
    expect(dup).toMatchObject({ duplicate: true, event: { id: first.event.id } });
    await expect(scanAndConfirm(employee, session.id, at(60 + 121), { action: "clock_in" })).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
    const attempts = await db
      .select({ result: scanAttempts.result })
      .from(scanAttempts)
      .where(and(eq(scanAttempts.employeeId, employee.id), eq(scanAttempts.result, "duplicate")));
    expect(attempts).toHaveLength(1);
  });

  it("requires acknowledgement for a quick reversal, then records it with a flag", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    await scanAndConfirm(employee, session.id, at(60));
    await expect(scanAndConfirm(employee, session.id, at(120), { action: "clock_out" })).rejects.toMatchObject({
      code: "QUICK_REVERSAL_ACK_REQUIRED",
    });
    const out = await scanAndConfirm(employee, session.id, at(125), { action: "clock_out", ack: true });
    expect(out.flags).toContain("quick_reversal");
    const normal = await scanAndConfirm(employee, session.id, at(125 + 200), { action: "clock_in" });
    expect(normal.flags).not.toContain("quick_reversal");
  });

  it("accepts but flags missing GPS and locations outside the geofence", async () => {
    const { session } = await scenario();
    const noGps = await makeUser();
    const far = await makeUser();
    const a = await scanAndConfirm(noGps, session.id, at(60), { location: null });
    const b = await scanAndConfirm(far, session.id, at(60), { location: FAR_AWAY });
    expect(a.event.geoStatus).toBe("unavailable");
    expect((await flagsFor(a.event.id)).map((f) => f.type)).toContain("gps_unavailable");
    expect(b.event.geoStatus).toBe("outside");
    expect((await flagsFor(b.event.id)).map((f) => f.type)).toContain("outside_geofence");
  });

  it("flags both events when two accounts use the same device on the same day", async () => {
    const { session } = await scenario();
    const a = await makeUser();
    const b = await makeUser();
    const shared = { deviceToken: "shared-device-token-0123456789-abcdefgh" };
    const first = await scanAndConfirm(a, session.id, at(60), { meta: shared });
    const second = await scanAndConfirm(b, session.id, at(90), { meta: shared });
    expect(second.flags).toContain("shared_device");
    expect((await flagsFor(first.event.id)).map((f) => f.type)).toContain("shared_device");
  });

  it("rate-limits scans per user", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    const c = ctx(employee, at(60), { ip: null });
    for (let i = 0; i < 10; i++) await scanToken(c, { token: tokenFor(session.id, at(60)) });
    await expect(scanToken(c, { token: tokenFor(session.id, at(60)) })).rejects.toMatchObject({ code: "RATE_LIMITED" });
  });

  it("flags a long shift on clock-out", async () => {
    const { workplace, manager, session } = await scenario();
    const employee = await makeUser();
    await scanAndConfirm(employee, session.id, at(60));
    const nightLead = await makeUser({ isLeadEligible: true });
    await makeDuty(nightLead, workplace.id, manager, at(hours(16)), at(hours(20)));
    const { session: later } = await startSession(ctx(nightLead, at(hours(17))), {
      workplaceId: workplace.id,
      location: AT_OFFICE,
    });
    const out = await scanAndConfirm(employee, later.id, at(hours(17) + 60));
    expect(out.flags).toContain("long_shift");
  });
});

describe("verifier roster", () => {
  it("shows verified events with geofence status only, and rejected attempts", async () => {
    const { session, lead } = await scenario();
    const employee = await makeUser({ name: "Ana Santos" });
    await scanAndConfirm(employee, session.id, at(60), { location: FAR_AWAY });
    const late = await makeUser({ name: "Late Person" });
    await scanToken(ctx(late, at(200)), { token: tokenFor(session.id, at(100)) }).catch(() => null);
    const roster = await sessionRoster(ctx(lead, at(300)), session.id);
    expect(roster.events[0]).toMatchObject({ employee: { name: "Ana Santos" }, geoStatus: "outside" });
    expect(JSON.stringify(roster)).not.toMatch(/latitude|longitude|14\.6/);
    expect(roster.attention.some((a) => a.kind === "rejected" && a.reason === "expired")).toBe(true);
    expect(roster.attention.some((a) => a.kind === "flagged")).toBe(true);
  });

  it("hides another verifier's session from an unrelated user", async () => {
    const { session } = await scenario();
    const stranger = await makeUser();
    await expect(sessionRoster(ctx(stranger, at(60)), session.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
  });
});

describe("QR issuing", () => {
  it("issues a scan URL with seconds until expiry, and stops after duty ends", async () => {
    const { session, lead } = await scenario();
    const qr = await issueQrToken(ctx(lead, at(65)), session.id);
    expect(qr.url).toMatch(/^http:\/\/localhost:3000\/scan\?t=v1\./);
    expect(qr.expiresIn).toBeGreaterThan(0);
    expect(qr.expiresIn).toBeLessThanOrEqual(30);
    await expect(issueQrToken(ctx(lead, at(hours(9))), session.id)).rejects.toMatchObject({
      code: "AUTHORITY_EXPIRED",
    });
  });
});
