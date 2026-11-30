import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { attendanceEvents, auditLog, correctionRequests } from "@/server/db/schema";
import { audit } from "@/server/audit";
import { at, AT_OFFICE, makeUser, scanAndConfirm, scenario } from "../support/fixtures";

afterAll(() => closeDb());

const APPEND_ONLY = { cause: { message: expect.stringMatching(/append-only/) } };

async function asAppRole<T>(fn: (tx: Parameters<Parameters<typeof db.transaction>[0]>[0]) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`set local role arnic_app`);
    return fn(tx);
  });
}

describe("append-only enforcement", () => {
  it("rejects UPDATE and DELETE on attendance events, even as the app role", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    const { event } = await scanAndConfirm(employee, session.id, at(60));

    await expect(
      asAppRole((tx) => tx.execute(sql`update attendance_events set effective_at = now() where id = ${event.id}`)),
    ).rejects.toThrow();
    await expect(
      asAppRole((tx) => tx.execute(sql`delete from attendance_events where id = ${event.id}`)),
    ).rejects.toThrow();
    await expect(
      db.execute(sql`update attendance_events set effective_at = now() where id = ${event.id}`),
    ).rejects.toMatchObject(APPEND_ONLY);
    await expect(db.execute(sql`delete from attendance_events where id = ${event.id}`)).rejects.toMatchObject(
      APPEND_ONLY,
    );
  });

  it("rejects UPDATE, DELETE and TRUNCATE on the audit log", async () => {
    await audit(db, { id: null, role: "system" }, { action: "test", entityType: "test", entityId: randomUUID() });
    await expect(asAppRole((tx) => tx.execute(sql`update audit_log set action = 'x'`))).rejects.toThrow();
    await expect(db.execute(sql`delete from audit_log`)).rejects.toMatchObject(APPEND_ONLY);
    await expect(db.execute(sql`truncate audit_log`)).rejects.toMatchObject(APPEND_ONLY);
    const [{ n }] = (await db.execute<{ n: number }>(sql`select count(*)::int as n from ${auditLog}`)).rows;
    expect(n).toBeGreaterThan(0);
  });

  it("lets the app role insert and read events", async () => {
    const rows = await asAppRole((tx) => tx.select({ id: attendanceEvents.id }).from(attendanceEvents).limit(1));
    expect(Array.isArray(rows)).toBe(true);
  });
});

describe("database constraints", () => {
  it("rejects an event verified by the employee themselves", async () => {
    const { workplace, lead, session } = await scenario();
    await expect(
      db.insert(attendanceEvents).values({
        employeeId: lead.id,
        workplaceId: workplace.id,
        eventType: "clock_in",
        effectiveAt: at(10),
        recordedAt: at(10),
        source: "qr",
        verificationStatus: "verified",
        sessionId: session.id,
        scanAttemptId: null,
        verifierId: lead.id,
        verifierType: "duty_lead",
        createdBy: lead.id,
      }),
    ).rejects.toThrow();
  });

  it("rejects a temporary-verifier event without the authority snapshot", async () => {
    const { workplace, lead } = await scenario();
    const employee = await makeUser();
    await expect(
      db.insert(attendanceEvents).values({
        employeeId: employee.id,
        workplaceId: workplace.id,
        eventType: "clock_in",
        effectiveAt: at(10),
        recordedAt: at(10),
        source: "exception",
        verificationStatus: "unverified",
        exceptionReason: "x",
        verifierId: lead.id,
        verifierType: "temporary",
        createdBy: employee.id,
      }),
    ).rejects.toThrow();
  });

  it("rejects an exception event without a reason", async () => {
    const { workplace } = await scenario();
    const employee = await makeUser();
    await expect(
      db.insert(attendanceEvents).values({
        employeeId: employee.id,
        workplaceId: workplace.id,
        eventType: "clock_out",
        effectiveAt: at(10),
        recordedAt: at(10),
        source: "exception",
        verificationStatus: "unverified",
        createdBy: employee.id,
      }),
    ).rejects.toThrow();
  });

  it("rejects a reviewer deciding their own correction", async () => {
    const { workplace } = await scenario();
    const employee = await makeUser();
    await expect(
      db.insert(correctionRequests).values({
        employeeId: employee.id,
        workplaceId: workplace.id,
        kind: "add_missing",
        requestedEventType: "clock_out",
        requestedEffectiveAt: at(100),
        reason: "Forgot",
        status: "approved",
        reviewedBy: employee.id,
        reviewedAt: at(200),
        decisionReason: "ok",
      }),
    ).rejects.toThrow();
  });

  it("allows an event to be voided only once", async () => {
    const { workplace, session, manager } = await scenario();
    const employee = await makeUser();
    const { event } = await scanAndConfirm(employee, session.id, at(60), { location: AT_OFFICE });
    const [req] = await db
      .insert(correctionRequests)
      .values({
        employeeId: employee.id,
        workplaceId: workplace.id,
        kind: "void",
        targetEventId: event.id,
        reason: "Wrong",
        status: "approved",
        reviewedBy: manager.id,
        reviewedAt: at(100),
        decisionReason: "ok",
      })
      .returning();
    const voidRow = {
      employeeId: employee.id,
      workplaceId: workplace.id,
      eventType: "void" as const,
      effectiveAt: at(60),
      recordedAt: at(100),
      source: "correction" as const,
      verificationStatus: "manager_corrected" as const,
      voidsEventId: event.id,
      correctionRequestId: req.id,
      createdBy: manager.id,
    };
    await db.insert(attendanceEvents).values(voidRow);
    await expect(db.insert(attendanceEvents).values(voidRow)).rejects.toThrow();
  });
});
