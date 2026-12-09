import { eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import {
  attendanceEvents,
  attendanceFlags,
  auditLog,
  storeDevicePairings,
  user,
  verificationSessions,
} from "@/server/db/schema";
import { authenticateStore } from "@/server/store-auth";
import { insertGrants } from "@/server/services/access";
import { listUsers } from "@/server/services/admin";
import { exceptionClockOut } from "@/server/services/exceptions";
import { leaveOverview } from "@/server/services/leave";
import { grantCandidates, leadCandidates } from "@/server/services/options";
import { listPayRecords } from "@/server/services/pay-records";
import { scheduleBoard } from "@/server/services/schedules";
import { startSession, startStoreSession } from "@/server/services/sessions";
import {
  createStoreDevice,
  listStoreDevices,
  pairStoreDevice,
  setStoreDeviceEnabled,
  unpairStoreDevice,
} from "@/server/services/store-devices";
import { teamTimesheets } from "@/server/services/timesheets";
import {
  at,
  AT_OFFICE,
  ctx,
  FAR_AWAY,
  hours,
  makeDuty,
  makeManager,
  makeSuperuser,
  makeUser,
  makeWorkplace,
  root,
  scanAndConfirm,
} from "../support/fixtures";

afterAll(() => closeDb());

/** A solo store with a manager and a paired, running store device. */
async function soloStore(location: typeof AT_OFFICE | null = AT_OFFICE) {
  const workplace = await makeWorkplace();
  const manager = await makeManager([workplace.id]);
  const employee = await makeUser({ homeWorkplaceId: workplace.id, name: "Solo employee" });
  const created = await createStoreDevice(ctx(manager, at(1)), { workplaceId: workplace.id, name: "Counter laptop" });
  const paired = await pairStoreDevice(ctx(manager, at(2)), created.id, { location });
  const store = (await authenticateStore(paired.token))!;
  const started = await startStoreSession(
    ctx(store.actor, at(3)),
    { pairingId: store.pairing.id, workplaceId: workplace.id },
    { location },
  );
  return { workplace, manager, employee, deviceId: created.id, token: paired.token, store, session: started.session };
}

describe("store devices: existing verification is unchanged", () => {
  it("a Lead on Duty and a manager still verify at a workplace whose store device is running", async () => {
    const { workplace, manager, employee } = await soloStore();
    const lead = await makeUser({ isLeadEligible: true, name: "Visiting lead" });
    await makeDuty(lead, workplace.id, manager, at(0), at(hours(9)));
    const { session: leadSession } = await startSession(ctx(lead, at(10)), {
      workplaceId: workplace.id,
      location: AT_OFFICE,
    });
    const byLead = await scanAndConfirm(employee, leadSession.id, at(60));
    const [e1] = await db.select().from(attendanceEvents).where(eq(attendanceEvents.id, byLead.event.id));
    expect(e1).toMatchObject({ verifierId: lead.id, verifierType: "duty_lead", verificationStatus: "verified" });

    const visitor = await makeManager([workplace.id]);
    const { session: mgrSession } = await startSession(ctx(visitor, at(100)), {
      workplaceId: workplace.id,
      location: AT_OFFICE,
    });
    expect(mgrSession.authorityType).toBe("manager");
    const byManager = await scanAndConfirm(employee, mgrSession.id, at(hours(4)));
    const [e2] = await db.select().from(attendanceEvents).where(eq(attendanceEvents.id, byManager.event.id));
    expect(e2).toMatchObject({ verifierId: visitor.id, verifierType: "manager" });
  });
});

describe("store devices: database rules", () => {
  it("allows one active pairing per device and refuses permissions for store devices", async () => {
    const { deviceId, manager } = await soloStore();
    await expect(
      db.insert(storeDevicePairings).values({
        storeDeviceId: deviceId,
        tokenHash: "another-hash",
        pairedBy: manager.id,
        geoStatus: "inside",
      }),
    ).rejects.toThrow();
    await expect(
      insertGrants(db, {
        userId: deviceId,
        permissions: ["oversight.view"],
        workplaceIds: null,
        grantedBy: (await root()).id,
        reason: "Should fail",
      }),
    ).rejects.toThrow();
  });

  it("requires a pairing on store-device sessions and only on them", async () => {
    const { workplace, deviceId } = await soloStore();
    await db
      .update(verificationSessions)
      .set({ endedAt: at(5), endReason: "manual" })
      .where(eq(verificationSessions.verifierId, deviceId));
    await expect(
      db.insert(verificationSessions).values({
        verifierId: deviceId,
        workplaceId: workplace.id,
        authorityType: "store_device",
        authorityStartsAt: at(5),
        authorityEndsAt: at(hours(1)),
        startedAt: at(5),
        startGeoStatus: "inside",
      }),
    ).rejects.toThrow();
  });
});

describe("store devices: verifying a lone employee", () => {
  it("verifies the lone employee with no flags, labelled as a store device", async () => {
    const { employee, session, deviceId } = await soloStore();
    expect(session).toMatchObject({ authorityType: "store_device", startGeoStatus: "inside" });
    const res = await scanAndConfirm(employee, session.id, at(60));
    expect(res.flags).toEqual([]);
    expect(res.event.verifier).toMatchObject({ id: deviceId, type: "store_device", name: "Counter laptop" });
    const [event] = await db.select().from(attendanceEvents).where(eq(attendanceEvents.id, res.event.id));
    expect(event).toMatchObject({ verifierType: "store_device", verificationStatus: "verified" });
  });

  it("can verify a Lead on Duty, and the employee's own checks still apply", async () => {
    const { workplace, manager, session } = await soloStore();
    const lead = await makeUser({ isLeadEligible: true, homeWorkplaceId: workplace.id });
    await makeDuty(lead, workplace.id, manager, at(0), at(hours(9)));
    const res = await scanAndConfirm(lead, session.id, at(60), { location: FAR_AWAY });
    expect(res.event.verifier.type).toBe("store_device");
    expect(res.flags).toContain("outside_geofence");
  });

  it("records a setup outside the workplace and flags the session that starts there, without refusing", async () => {
    const { session, deviceId, store } = await soloStore(FAR_AWAY);
    expect(store.pairing.geoStatus).toBe("outside");
    expect(session.startGeoStatus).toBe("outside");
    const flags = await db.select().from(attendanceFlags).where(eq(attendanceFlags.employeeId, deviceId));
    expect(flags.map((f) => [f.type, f.sessionId])).toEqual([["verifier_outside_geofence", session.id]]);
  });

  it("returns the running session, and starts a new one after the time limit", async () => {
    const { store, workplace, session } = await soloStore();
    const sctx = (s: number) => ctx(store.actor, at(s));
    const ids = { pairingId: store.pairing.id, workplaceId: workplace.id };
    const again = await startStoreSession(sctx(60), ids, { location: AT_OFFICE });
    expect(again).toMatchObject({ started: false, session: { id: session.id } });
    const later = await startStoreSession(sctx(hours(16) + 10), ids, { location: AT_OFFICE });
    expect(later.started).toBe(true);
    expect(later.session.id).not.toBe(session.id);
  });
});

describe("store devices: pairing, unpairing and disabling", () => {
  it("pairing again unpairs the first browser", async () => {
    const { manager, deviceId, token } = await soloStore();
    const second = await pairStoreDevice(ctx(manager, at(50)), deviceId, { location: AT_OFFICE });
    expect(await authenticateStore(token)).toBeNull();
    expect(await authenticateStore(second.token)).not.toBeNull();
  });

  it("disabling ends the session so the next scan is refused, and exception clock-out becomes available", async () => {
    const { manager, employee, session, deviceId, token } = await soloStore();
    await scanAndConfirm(employee, session.id, at(60));
    await expect(
      exceptionClockOut(ctx(employee, at(hours(1))), { reason: "Laptop is on", location: AT_OFFICE }),
    ).rejects.toMatchObject({ code: "ACTIVE_SESSION_EXISTS" });

    await setStoreDeviceEnabled(ctx(manager, at(hours(2))), deviceId, false, { reason: "Laptop stolen" });
    expect(await authenticateStore(token)).toBeNull();
    await expect(scanAndConfirm(employee, session.id, at(hours(2) + 10))).rejects.toMatchObject({
      code: "SESSION_INACTIVE",
    });
    const out = await exceptionClockOut(ctx(employee, at(hours(3))), { reason: "Laptop gone", location: AT_OFFICE });
    expect(out.flags).toContain("exception_clock_out");
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, deviceId));
    expect(audits.map((a) => a.action)).toEqual(
      expect.arrayContaining(["store_device.create", "store_device.disable"]),
    );
  });

  it("unpairing needs a reason and stops the browser", async () => {
    const { manager, deviceId, token } = await soloStore();
    await expect(unpairStoreDevice(ctx(manager, at(50)), deviceId, { reason: "" })).rejects.toMatchObject({
      name: "ZodError",
    });
    await unpairStoreDevice(ctx(manager, at(50)), deviceId, { reason: "New laptop" });
    expect(await authenticateStore(token)).toBeNull();
    await expect(unpairStoreDevice(ctx(manager, at(51)), deviceId, { reason: "Again" })).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
  });

  it("only people with store_devices.manage for the workplace can manage its devices", async () => {
    const { deviceId, workplace } = await soloStore();
    const outsider = await makeManager([(await makeWorkplace()).id]);
    await expect(
      setStoreDeviceEnabled(ctx(outsider, at(50)), deviceId, false, { reason: "Not mine" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      createStoreDevice(ctx(await makeUser(), at(50)), { workplaceId: workplace.id, name: "Rogue" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const listed = await listStoreDevices(ctx(await makeSuperuser(), at(50)));
    expect(listed.find((d) => d.id === deviceId)).toMatchObject({ active: true, pairing: { geoStatus: "inside" } });
  });
});

describe("store devices: never listed as people", () => {
  it("is missing from users, pickers, schedules, timesheets, leave and pay records", async () => {
    const { deviceId, workplace } = await soloStore();
    const boss = await makeSuperuser();
    const c = ctx(boss, at(50));
    const [device] = await db.select().from(user).where(eq(user.id, deviceId));
    expect(device.isStoreDevice).toBe(true);
    const lists: string[][] = [
      (await listUsers(c)).map((u) => u.id),
      (await leadCandidates()).map((u) => u.id),
      (await grantCandidates(c)).map((u) => u.id),
      (await scheduleBoard(c, { from: "2026-11-01", to: "2026-11-30" })).people.map((p) => p.id),
      (await teamTimesheets(c, { from: "2026-11-01", to: "2026-11-15", workplaceId: workplace.id })).rows.map(
        (r) => r.id,
      ),
      (await leaveOverview(c, 2026)).people.map((p) => p.id),
      (await listPayRecords(c)).map((p) => p.id),
    ];
    for (const ids of lists) expect(ids).not.toContain(deviceId);
    // Sanity: the lists do contain people.
    expect(lists[0].length).toBeGreaterThan(0);
  });
});
