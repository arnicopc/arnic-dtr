import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { attendanceFlags, auditLog, deviceChangeRequests, deviceRegistrations, devices } from "@/server/db/schema";
import { auth } from "@/server/auth/auth";
import { sha256 } from "@/server/crypto";
import { checkRegistration, DEVICE_COOKIE, purgeOldPhoneDetails, pruneStaleDevices } from "@/server/devices";
import { createUserRecord, createUserSchema } from "@/server/services/admin";
import { exceptionClockOut } from "@/server/services/exceptions";
import { endSession } from "@/server/services/sessions";
import {
  cancelPhoneRequest,
  decidePhoneRequest,
  listPhoneRequests,
  myPhoneStatus,
  phoneHistory,
  removePhoneRegistration,
  requestPhoneChange,
} from "@/server/services/device-registrations";
import {
  at,
  AT_OFFICE,
  ctx,
  grant,
  hours,
  makeManager,
  makeUser,
  makeWorkplace,
  scanAndConfirm,
  scenario,
} from "../support/fixtures";

afterAll(() => closeDb());

const phone = (label: string) => `phone-${label}-${randomUUID()}-padding-to-32-chars`;

const activeRegistration = async (userId: string) => {
  const [row] = await db
    .select()
    .from(deviceRegistrations)
    .where(and(eq(deviceRegistrations.userId, userId), isNull(deviceRegistrations.endedAt)));
  return row ?? null;
};

const flagsOf = (eventId: string) =>
  db
    .select({ type: attendanceFlags.type, note: attendanceFlags.note })
    .from(attendanceFlags)
    .where(eq(attendanceFlags.eventId, eventId));

describe("registered phones: database rules", () => {
  it("allows only one active registration per employee and per phone", async () => {
    const a = await makeUser();
    const b = await makeUser();
    const hashA = sha256(phone("a"));
    await db.insert(deviceRegistrations).values({ userId: a.id, deviceTokenHash: hashA, source: "first_use" });
    await expect(
      db
        .insert(deviceRegistrations)
        .values({ userId: a.id, deviceTokenHash: sha256(phone("a2")), source: "first_use" }),
    ).rejects.toThrow();
    await expect(
      db.insert(deviceRegistrations).values({ userId: b.id, deviceTokenHash: hashA, source: "first_use" }),
    ).rejects.toThrow();
  });

  it("allows only one pending request per employee", async () => {
    const a = await makeUser();
    await db.insert(deviceChangeRequests).values({ userId: a.id, deviceTokenHash: sha256(phone("r1")) });
    await expect(
      db.insert(deviceChangeRequests).values({ userId: a.id, deviceTokenHash: sha256(phone("r2")) }),
    ).rejects.toThrow();
  });
});

describe("registered phones: automatic registration and flags", () => {
  it("registers the first phone an employee records attendance on, and raises no device flag", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    const res = await scanAndConfirm(employee, session.id, at(60));
    expect(res.flags).not.toContain("unregistered_device");
    expect(res.flags).not.toContain("new_device");
    const reg = await activeRegistration(employee.id);
    expect(reg).toMatchObject({ source: "first_use", userAgent: "vitest" });
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, reg!.id));
    expect(audits.map((x) => x.action)).toEqual(["device.registered"]);
  });

  it("flags attendance from an unknown phone without blocking it", async () => {
    const { session } = await scenario();
    const employee = await makeUser();
    await scanAndConfirm(employee, session.id, at(60), { meta: { deviceToken: phone("own") } });
    const res = await scanAndConfirm(employee, session.id, at(hours(4)), {
      meta: { deviceToken: phone("other") },
    });
    expect(res.event.type).toBe("clock_out");
    expect(res.flags).toContain("unregistered_device");
    expect(await flagsOf(res.event.id)).toContainEqual({
      type: "unregistered_device",
      note: "Not the employee's registered phone.",
    });
  });

  it("flags attendance from a colleague's registered phone with a note that names nobody", async () => {
    const { session } = await scenario();
    const owner = await makeUser();
    const borrower = await makeUser();
    const shared = phone("shared");
    await scanAndConfirm(owner, session.id, at(60), { meta: { deviceToken: shared } });
    await scanAndConfirm(borrower, session.id, at(90), { meta: { deviceToken: phone("borrower-own") } });
    const res = await scanAndConfirm(borrower, session.id, at(hours(4)), { meta: { deviceToken: shared } });
    expect(await flagsOf(res.event.id)).toContainEqual({
      type: "unregistered_device",
      note: "Phone registered to another employee.",
    });
  });

  it("does not register a colleague's phone as someone's first phone", async () => {
    const { session } = await scenario();
    const owner = await makeUser();
    const newcomer = await makeUser();
    const shared = phone("owner");
    await scanAndConfirm(owner, session.id, at(60), { meta: { deviceToken: shared } });
    const res = await scanAndConfirm(newcomer, session.id, at(90), { meta: { deviceToken: shared } });
    expect(res.flags).toContain("unregistered_device");
    expect(await activeRegistration(newcomer.id)).toBeNull();
    // Their own phone registers on next use.
    const mine = phone("newcomer");
    await scanAndConfirm(newcomer, session.id, at(hours(4)), { meta: { deviceToken: mine } });
    expect((await activeRegistration(newcomer.id))?.deviceTokenHash).toBe(sha256(mine));
  });

  it("adds the flag to an exception clock-out from another phone", async () => {
    const { session, lead } = await scenario();
    const employee = await makeUser();
    await scanAndConfirm(employee, session.id, at(60), { meta: { deviceToken: phone("own") } });
    await endSession(ctx(lead, at(hours(2))), session.id);
    const res = await exceptionClockOut(ctx(employee, at(hours(3)), { deviceToken: phone("other") }), {
      reason: "Lead left early",
      location: AT_OFFICE,
    });
    expect(res.flags).toEqual(expect.arrayContaining(["exception_clock_out", "unregistered_device"]));
  });

  it("registers exactly one phone when two first uses race", async () => {
    const employee = await makeUser();
    const phones = Array.from({ length: 6 }, (_, i) => sha256(phone(`race-${i}`)));
    const results = await Promise.all(
      phones.map((tokenHash) =>
        db.transaction((tx) =>
          checkRegistration(tx, {
            userId: employee.id,
            tokenHash,
            userAgent: null,
            now: at(10),
            actor: { id: employee.id, role: "employee" },
          }),
        ),
      ),
    );
    expect(results.filter((r) => r === "auto_registered")).toHaveLength(1);
    expect(results.filter((r) => r === "unknown")).toHaveLength(5);
    const rows = await db.select().from(deviceRegistrations).where(eq(deviceRegistrations.userId, employee.id));
    expect(rows).toHaveLength(1);
  });
});

describe("registered phones: sign-in", () => {
  const PASSWORD = "Correct-Horse-42";

  async function account() {
    const username = `dev-${randomUUID().slice(0, 8)}`;
    const row = await createUserRecord(
      db,
      createUserSchema.parse({ username, name: "Phone Test", password: PASSWORD }),
    );
    return { username, id: row.id };
  }

  async function signIn(username: string, cookie?: string) {
    const headers = new Headers({
      "x-forwarded-for": `198.51.100.${Math.floor(Math.random() * 200)}`,
      "user-agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) Safari/604.1",
    });
    if (cookie) headers.set("cookie", `${DEVICE_COOKIE}=${cookie}`);
    return auth.api.signInUsername({ body: { username, password: PASSWORD }, headers, asResponse: true });
  }

  it("registers the phone on first sign-in, setting the device cookie when it is missing", async () => {
    const { username, id } = await account();
    const res = await signIn(username);
    expect(res.status).toBe(200);
    const setCookie = res.headers.getSetCookie().find((c) => c.startsWith(`${DEVICE_COOKIE}=`));
    expect(setCookie).toMatch(/HttpOnly/i);
    const token = setCookie!.split(";")[0].split("=")[1];
    const reg = await activeRegistration(id);
    expect(reg?.deviceTokenHash).toBe(sha256(token));
    expect(reg?.userAgent).toContain("iPhone");
  });

  it("keeps an existing device cookie and does not register a colleague's phone", async () => {
    const owner = await account();
    const other = await account();
    const shared = phone("signin");
    await signIn(owner.username, shared);
    const res = await signIn(other.username, shared);
    expect(res.status).toBe(200);
    expect(res.headers.getSetCookie().some((c) => c.startsWith(`${DEVICE_COOKIE}=`))).toBe(false);
    expect((await activeRegistration(owner.id))?.deviceTokenHash).toBe(sha256(shared));
    expect(await activeRegistration(other.id)).toBeNull();
  });
});

describe("registered phones: requests, decisions and removal", () => {
  async function setup() {
    const workplace = await makeWorkplace();
    const manager = await makeManager([workplace.id]);
    const employee = await makeUser({ homeWorkplaceId: workplace.id });
    const oldPhone = phone("old");
    const newPhone = phone("new");
    const onOld = (s = 10) =>
      ctx(employee, at(s), { deviceToken: oldPhone, userAgent: "Mozilla/5.0 (iPhone) Safari/604.1" });
    const onNew = (s = 20) =>
      ctx(employee, at(s), {
        deviceToken: newPhone,
        userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/130.0 Mobile Safari/537.36",
      });
    await checkRegistration(db, {
      userId: employee.id,
      tokenHash: sha256(oldPhone),
      userAgent: "Mozilla/5.0 (iPhone) Safari/604.1",
      now: at(5),
      actor: { id: employee.id, role: "employee" },
    });
    return { workplace, manager, employee, oldPhone, newPhone, onOld, onNew };
  }

  it("shows the status of the phone in use", async () => {
    const { onOld, onNew } = await setup();
    expect(await myPhoneStatus(onOld())).toMatchObject({
      status: "registered",
      registered: { description: "Safari on iPhone" },
    });
    expect((await myPhoneStatus(onNew())).status).toBe("unknown");
  });

  it("approval replaces the registered phone, and the old phone is no longer registered", async () => {
    const { manager, employee, newPhone, onNew, onOld } = await setup();
    const { requestId } = await requestPhoneChange(onNew(), { reason: "Upgraded my phone" });
    const queue = await listPhoneRequests(ctx(manager, at(30)));
    expect(queue.find((r) => r.id === requestId)).toMatchObject({
      requestedPhone: "Chrome on Android phone",
      currentPhone: "Safari on iPhone",
      reason: "Upgraded my phone",
    });
    await decidePhoneRequest(ctx(manager, at(40)), requestId!, { decision: "approve" });
    const reg = await activeRegistration(employee.id);
    expect(reg).toMatchObject({ deviceTokenHash: sha256(newPhone), source: "approved_request", requestId });
    expect((await myPhoneStatus(onOld(50))).status).toBe("unknown");
    expect((await myPhoneStatus(onNew(50))).status).toBe("registered");
    const history = await phoneHistory(ctx(manager, at(60)), employee.id);
    expect(history.registrations.map((r) => r.endedReason)).toEqual([null, "replaced"]);
    const audits = await db.select().from(auditLog).where(eq(auditLog.entityId, requestId!));
    expect(audits.map((a) => a.action).sort()).toEqual(["device.request", "device.request.approve"]);
  });

  it("rejection needs a reason, keeps the phone and is shown to the employee", async () => {
    const { manager, employee, oldPhone, onNew } = await setup();
    const { requestId } = await requestPhoneChange(onNew(), {});
    await expect(decidePhoneRequest(ctx(manager, at(30)), requestId!, { decision: "reject" })).rejects.toMatchObject({
      name: "ZodError",
    });
    await decidePhoneRequest(ctx(manager, at(30)), requestId!, { decision: "reject", reason: "Use your work phone" });
    expect((await activeRegistration(employee.id))?.deviceTokenHash).toBe(sha256(oldPhone));
    expect((await myPhoneStatus(onNew(40))).lastDecision).toMatchObject({
      status: "rejected",
      reason: "Use your work phone",
    });
  });

  it("refuses a request for the registered phone or a colleague's phone", async () => {
    const { onOld, workplace } = await setup();
    await expect(requestPhoneChange(onOld(), {})).rejects.toMatchObject({ code: "INVALID_STATE" });
    const colleague = await makeUser({ homeWorkplaceId: workplace.id });
    const colleaguePhone = phone("colleague");
    await checkRegistration(db, {
      userId: colleague.id,
      tokenHash: sha256(colleaguePhone),
      userAgent: null,
      now: at(5),
      actor: { id: colleague.id, role: "employee" },
    });
    const { employee } = await setup();
    await expect(requestPhoneChange(ctx(employee, at(20), { deviceToken: colleaguePhone }), {})).rejects.toMatchObject({
      code: "INVALID_STATE",
      message: "This phone is registered to another employee.",
    });
  });

  it("registers straight away when the employee has no registered phone", async () => {
    const employee = await makeUser();
    const mine = phone("first");
    const res = await requestPhoneChange(ctx(employee, at(10), { deviceToken: mine }), {});
    expect(res).toEqual({ registered: true, requestId: null });
    expect((await activeRegistration(employee.id))?.deviceTokenHash).toBe(sha256(mine));
  });

  it("a second request replaces the pending one, and the employee can cancel", async () => {
    const { employee, onNew } = await setup();
    const first = await requestPhoneChange(onNew(), {});
    const second = await requestPhoneChange(ctx(employee, at(30), { deviceToken: phone("third") }), {});
    const rows = await db.select().from(deviceChangeRequests).where(eq(deviceChangeRequests.userId, employee.id));
    expect(rows.find((r) => r.id === first.requestId)?.status).toBe("cancelled");
    expect(rows.find((r) => r.id === second.requestId)?.status).toBe("pending");
    await cancelPhoneRequest(ctx(employee, at(40)), second.requestId!);
    await expect(cancelPhoneRequest(ctx(employee, at(41)), second.requestId!)).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
  });

  it("approval fails if the phone has since been registered to someone else", async () => {
    const { manager, newPhone, onNew, workplace } = await setup();
    const { requestId } = await requestPhoneChange(onNew(), {});
    const other = await makeUser({ homeWorkplaceId: workplace.id });
    await checkRegistration(db, {
      userId: other.id,
      tokenHash: sha256(newPhone),
      userAgent: null,
      now: at(25),
      actor: { id: other.id, role: "employee" },
    });
    await expect(decidePhoneRequest(ctx(manager, at(30)), requestId!, { decision: "approve" })).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
    const [row] = await db.select().from(deviceChangeRequests).where(eq(deviceChangeRequests.id, requestId!));
    expect(row.status).toBe("pending");
  });

  it("refuses managers out of scope, and employees without a home workplace need an all-workplaces grant", async () => {
    const { employee, onNew } = await setup();
    const { requestId } = await requestPhoneChange(onNew(), {});
    const outsider = await makeManager([(await makeWorkplace()).id]);
    await expect(decidePhoneRequest(ctx(outsider, at(30)), requestId!, { decision: "approve" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    expect((await listPhoneRequests(ctx(outsider, at(30)))).some((r) => r.userId === employee.id)).toBe(false);

    const homeless = await makeUser();
    await checkRegistration(db, {
      userId: homeless.id,
      tokenHash: sha256(phone("homeless-old")),
      userAgent: null,
      now: at(5),
      actor: { id: homeless.id, role: "employee" },
    });
    const req = await requestPhoneChange(ctx(homeless, at(20), { deviceToken: phone("homeless-new") }), {});
    const scoped = await makeManager([(await makeWorkplace()).id]);
    await expect(
      decidePhoneRequest(ctx(scoped, at(30)), req.requestId!, { decision: "approve" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const everywhere = await grant(await makeUser({ role: "manager" }), ["devices.approve"], null);
    await decidePhoneRequest(ctx(everywhere, at(40)), req.requestId!, { decision: "approve" });
  });

  it("removing a registration lets the next phone register automatically", async () => {
    const { manager, employee } = await setup();
    await expect(removePhoneRegistration(ctx(manager, at(30)), employee.id, { reason: "" })).rejects.toMatchObject({
      name: "ZodError",
    });
    await removePhoneRegistration(ctx(manager, at(30)), employee.id, { reason: "Lost phone" });
    expect(await activeRegistration(employee.id)).toBeNull();
    await expect(removePhoneRegistration(ctx(manager, at(31)), employee.id, { reason: "Again" })).rejects.toMatchObject(
      { code: "INVALID_STATE" },
    );
    const { session } = await scenario();
    const replacement = phone("replacement");
    const res = await scanAndConfirm(employee, session.id, at(hours(1)), { meta: { deviceToken: replacement } });
    expect(res.flags).not.toContain("unregistered_device");
    expect((await activeRegistration(employee.id))?.deviceTokenHash).toBe(sha256(replacement));
  });

  it("superusers cannot decide or remove their own", async () => {
    const boss = await makeUser({ role: "admin", isSuperuser: true });
    await checkRegistration(db, {
      userId: boss.id,
      tokenHash: sha256(phone("boss-old")),
      userAgent: null,
      now: at(5),
      actor: { id: boss.id, role: "admin" },
    });
    const { requestId } = await requestPhoneChange(ctx(boss, at(20), { deviceToken: phone("boss-new") }), {});
    await expect(decidePhoneRequest(ctx(boss, at(30)), requestId!, { decision: "approve" })).rejects.toMatchObject({
      code: "SELF_APPROVAL",
    });
    await expect(removePhoneRegistration(ctx(boss, at(30)), boss.id, { reason: "Lost" })).rejects.toMatchObject({
      code: "SELF_APPROVAL",
    });
  });
});

describe("registered phones: retention", () => {
  it("never prunes a registered phone's device record, but prunes other stale devices", async () => {
    const employee = await makeUser();
    const kept = phone("kept");
    const stale = phone("stale");
    const old = new Date(Date.UTC(2020, 0, 1));
    await db.insert(devices).values([
      { userId: employee.id, deviceTokenHash: sha256(kept), firstSeen: old, lastSeen: old },
      { userId: employee.id, deviceTokenHash: sha256(stale), firstSeen: old, lastSeen: old },
    ]);
    await checkRegistration(db, {
      userId: employee.id,
      tokenHash: sha256(kept),
      userAgent: null,
      now: old,
      actor: { id: employee.id, role: "employee" },
    });
    await pruneStaleDevices(db, new Date(Date.UTC(2021, 0, 1)));
    const left = await db.select().from(devices).where(eq(devices.userId, employee.id));
    expect(left.map((d) => d.deviceTokenHash)).toEqual([sha256(kept)]);
    expect(await activeRegistration(employee.id)).not.toBeNull();
  });

  it("clears phone descriptions of ended registrations and decided requests after the retention period", async () => {
    const { manager, employee, onNew } = await (async () => {
      const workplace = await makeWorkplace();
      const m = await makeManager([workplace.id]);
      const e = await makeUser({ homeWorkplaceId: workplace.id });
      await checkRegistration(db, {
        userId: e.id,
        tokenHash: sha256(phone("ret-old")),
        userAgent: "Old phone UA",
        now: at(5),
        actor: { id: e.id, role: "employee" },
      });
      return {
        manager: m,
        employee: e,
        onNew: () => ctx(e, at(20), { deviceToken: phone("ret-new"), userAgent: "New phone UA" }),
      };
    })();
    const { requestId } = await requestPhoneChange(onNew(), {});
    await decidePhoneRequest(ctx(manager, at(30)), requestId!, { decision: "approve" });

    await purgeOldPhoneDetails(db, at(29));
    const before = await db.select().from(deviceRegistrations).where(eq(deviceRegistrations.userId, employee.id));
    expect(before.map((r) => r.userAgent).sort()).toEqual(["New phone UA", "Old phone UA"]);

    await purgeOldPhoneDetails(db, at(31));
    const regs = await db.select().from(deviceRegistrations).where(eq(deviceRegistrations.userId, employee.id));
    expect(regs.find((r) => r.endedAt)?.userAgent).toBeNull();
    expect(regs.find((r) => !r.endedAt)?.userAgent).toBe("New phone UA");
    const [req] = await db.select().from(deviceChangeRequests).where(eq(deviceChangeRequests.id, requestId!));
    expect(req.userAgent).toBeNull();
  });
});
