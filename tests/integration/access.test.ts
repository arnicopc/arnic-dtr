import { readFileSync } from "node:fs";
import { and, eq, isNull, sql } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { managerWorkplaces, permissionGrants, user } from "@/server/db/schema";
import { can, loadAccess } from "@/server/access";
import { assertAnotherSuperuser, updateUser } from "@/server/services/admin";
import { getUserAccess, grantAccess, listWhoHasAccess, revokeAccess, setSuperuser } from "@/server/services/access";
import { decideCorrection, listFlags, submitCorrection } from "@/server/services/review";
import { PRESETS } from "@/lib/permissions-catalogue";
import { requiresTwoFactor } from "@/server/policies";
import {
  at,
  ctx,
  makeAdmin,
  makeSuperuser,
  makeUser,
  makeWorkplace,
  root,
  scanAndConfirm,
  scenario,
} from "../support/fixtures";

afterAll(() => closeDb());

const activeGrants = (userId: string) =>
  db
    .select({ permission: permissionGrants.permission, workplaceId: permissionGrants.workplaceId })
    .from(permissionGrants)
    .where(and(eq(permissionGrants.userId, userId), isNull(permissionGrants.revokedAt)));

describe("grant constraints", () => {
  it("rejects organisation-wide permissions scoped to a workplace, self-signed grants and half revocations", async () => {
    const wp = await makeWorkplace();
    const person = await makeUser();
    const r = await root();
    const base = { userId: person.id, grantedBy: r.id, reason: "Test" };
    await expect(
      db.insert(permissionGrants).values({ ...base, permission: "users.manage", workplaceId: wp.id }),
    ).rejects.toThrow();
    await expect(
      db.insert(permissionGrants).values({ ...base, grantedBy: person.id, permission: "oversight.view" }),
    ).rejects.toThrow();
    await expect(
      db.insert(permissionGrants).values({ ...base, permission: "oversight.view", revokedAt: new Date() }),
    ).rejects.toThrow();
    await expect(db.insert(permissionGrants).values({ ...base, permission: "made.up" })).rejects.toThrow();
  });

  it("keeps one active grant per permission and scope", async () => {
    const person = await makeUser();
    const r = await root();
    await db
      .insert(permissionGrants)
      .values({ userId: person.id, grantedBy: r.id, reason: "x", permission: "oversight.view" });
    await expect(
      db
        .insert(permissionGrants)
        .values({ userId: person.id, grantedBy: r.id, reason: "x", permission: "oversight.view" }),
    ).rejects.toThrow();
  });
});

describe("migration from roles", () => {
  it("gives legacy managers exactly the Manager preset at their workplaces, and admins the administrator preset", async () => {
    await root();
    const wp = await makeWorkplace();
    const legacyManager = await makeUser({ role: "manager", name: "Legacy manager" });
    const legacyAdmin = await makeUser({ role: "admin", name: "Legacy admin" });
    await db.insert(managerWorkplaces).values({ managerId: legacyManager.id, workplaceId: wp.id });

    await runMigrationFile("drizzle/0003_migrate_roles_to_permissions.sql");
    await runMigrationFile("drizzle/0003_migrate_roles_to_permissions.sql");
    await runMigrationFile("drizzle/0005_payroll_phase1_data.sql");
    await runMigrationFile("drizzle/0005_payroll_phase1_data.sql");

    const mgr = await activeGrants(legacyManager.id);
    // Permissions added to the preset later (D-40, D-41) are deliberately not granted to existing managers.
    const addedLater: string[] = ["devices.approve", "store_devices.manage"];
    const presetAtMigration = PRESETS.manager.permissions.filter((p) => !addedLater.includes(p));
    expect(mgr.map((g) => g.permission).sort()).toEqual([...presetAtMigration].sort());
    expect(new Set(mgr.map((g) => g.workplaceId))).toEqual(new Set([wp.id]));

    const adm = await activeGrants(legacyAdmin.id);
    expect(adm.map((g) => g.permission).sort()).toEqual(
      [...PRESETS.administrator.permissions, "oversight.view"].sort(),
    );
    expect(adm.every((g) => g.workplaceId === null)).toBe(true);
  });

  it("gives current duty managers schedules, overtime and leave at the same workplaces, and nobody else", async () => {
    const r = await root();
    const [a, b] = [await makeWorkplace(), await makeWorkplace()];
    const scoped = await makeUser({ name: "Scoped manager" });
    const everywhere = await makeUser({ name: "Duty everywhere" });
    const viewer = await makeUser({ name: "Viewer" });
    const base = { grantedBy: r.id, reason: "Before payroll" };
    await db.insert(permissionGrants).values([
      { ...base, userId: scoped.id, permission: "duty.manage", workplaceId: a.id },
      { ...base, userId: scoped.id, permission: "duty.manage", workplaceId: b.id },
      { ...base, userId: everywhere.id, permission: "duty.manage", workplaceId: null },
      { ...base, userId: viewer.id, permission: "oversight.view", workplaceId: null },
    ]);

    await runMigrationFile("drizzle/0005_payroll_phase1_data.sql");
    await runMigrationFile("drizzle/0005_payroll_phase1_data.sql");

    const team = ["leave.manage", "overtime.decide", "schedules.manage"];
    const scopedGrants = (await activeGrants(scoped.id)).filter((g) => g.permission !== "duty.manage");
    expect(scopedGrants).toHaveLength(6);
    expect(new Set(scopedGrants.map((g) => g.permission))).toEqual(new Set(team));
    expect(new Set(scopedGrants.map((g) => g.workplaceId))).toEqual(new Set([a.id, b.id]));
    const all = (await activeGrants(everywhere.id)).filter((g) => g.permission !== "duty.manage");
    expect(all.map((g) => g.permission).sort()).toEqual(team);
    expect(all.every((g) => g.workplaceId === null)).toBe(true);
    expect((await activeGrants(viewer.id)).map((g) => g.permission)).toEqual(["oversight.view"]);
  });
});

async function runMigrationFile(path: string) {
  for (const stmt of readFileSync(path, "utf8").split("--> statement-breakpoint")) await db.execute(sql.raw(stmt));
}

describe("access management", () => {
  it("only superusers grant, nobody changes their own access", async () => {
    const userManager = await makeAdmin();
    const president = await makeSuperuser();
    const person = await makeUser();
    await expect(
      grantAccess(ctx(userManager, at(10)), person.id, {
        permissions: ["flags.decide"],
        scope: "all",
        reason: "Help out",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      grantAccess(ctx(president, at(10)), president.id, {
        permissions: ["flags.decide"],
        scope: "all",
        reason: "For myself",
      }),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    await expect(
      setSuperuser(ctx(userManager, at(10)), userManager.id, { value: true, reason: "Please" }),
    ).rejects.toMatchObject({
      code: expect.stringMatching(/FORBIDDEN|SELF_APPROVAL/),
    });
    const view = await getUserAccess(ctx(userManager, at(10)), person.id);
    expect(view.canEdit).toBe(false);
  });

  it("refuses workplace scope for organisation-wide permissions", async () => {
    const president = await makeSuperuser();
    const wp = await makeWorkplace();
    const person = await makeUser();
    await expect(
      grantAccess(ctx(president, at(10)), person.id, {
        permissions: ["settings.manage"],
        scope: [wp.id],
        reason: "Settings",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      grantAccess(ctx(president, at(10)), person.id, {
        permissions: ["payroll.prepare"],
        scope: [wp.id],
        reason: "Payroll for one site",
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      db.insert(permissionGrants).values({
        userId: person.id,
        grantedBy: president.id,
        reason: "Direct",
        permission: "payroll.approve",
        workplaceId: wp.id,
      }),
    ).rejects.toThrow();
  });

  it("the Payroll officer preset gives pay records and preparation for every workplace, and requires two-factor", async () => {
    const president = await makeSuperuser();
    const officer = await makeUser({ name: "Payroll officer" });
    await grantAccess(ctx(president, at(10)), officer.id, {
      permissions: [...PRESETS.payrollOfficer.permissions],
      scope: "all",
      reason: "Runs payroll",
    });
    const grants = await activeGrants(officer.id);
    expect(grants.map((g) => g.permission).sort()).toEqual(["payroll.employees", "payroll.prepare"]);
    expect(grants.every((g) => g.workplaceId === null)).toBe(true);
    expect(requiresTwoFactor(officer, await loadAccess(db, officer.id))).toBe(true);
  });

  it("grants an executive view of everything, and revocation applies immediately", async () => {
    const { workplace, session } = await scenario();
    const president = await makeSuperuser();
    const exec = await makeUser({ role: "manager", name: "Executive" });
    const employee = await makeUser();
    const { event } = await scanAndConfirm(employee, session.id, at(60), { location: null });

    await grantAccess(ctx(president, at(70)), exec.id, {
      permissions: [...PRESETS.executive.permissions],
      scope: "all",
      reason: "Board oversight",
    });
    const flags = await listFlags(ctx(exec, at(80)), { status: "open", q: employee.name });
    expect(flags.rows.some((r) => r.flag.eventId === event.id)).toBe(true);
    expect(can(await loadAccess(db, exec.id), "flags.decide", workplace.id)).toBe(false);

    const who = await listWhoHasAccess(ctx(president, at(80)));
    expect(who.find((p) => p.id === exec.id)?.grants.map((g) => g.permission)).toEqual(["oversight.view"]);

    const [g] = await activeGrants(exec.id);
    const [row] = await db
      .select({ id: permissionGrants.id })
      .from(permissionGrants)
      .where(and(eq(permissionGrants.userId, exec.id), eq(permissionGrants.permission, g.permission)));
    await revokeAccess(ctx(president, at(90)), exec.id, { grantId: row.id, reason: "Term ended" });
    expect((await listFlags(ctx(exec, at(100)), { status: "open" })).rows).toHaveLength(0);
    const history = await getUserAccess(ctx(president, at(100)), exec.id);
    expect(history.history[0]).toMatchObject({ permission: "oversight.view", revokeReason: "Term ended" });
  });

  it("superusers decide anywhere, but never their own correction", async () => {
    const { session } = await scenario();
    const president = await makeSuperuser("President");
    const second = await makeSuperuser("Vice president");
    const employee = await makeUser();
    const theirs = await scanAndConfirm(employee, session.id, at(60));
    const mine = await scanAndConfirm(president, session.id, at(65));
    const reqTheirs = await submitCorrection(ctx(employee, at(70)), {
      kind: "change_time",
      targetEventId: theirs.event.id,
      effectiveAt: at(30),
      reason: "Arrived earlier",
    });
    const reqMine = await submitCorrection(ctx(president, at(70)), {
      kind: "change_time",
      targetEventId: mine.event.id,
      effectiveAt: at(35),
      reason: "Arrived earlier",
    });
    await expect(
      decideCorrection(ctx(president, at(80)), reqTheirs.id, { decision: "approve", reason: "Confirmed" }),
    ).resolves.toHaveProperty("request.status", "approved");
    await expect(
      decideCorrection(ctx(president, at(80)), reqMine.id, { decision: "approve", reason: "Mine" }),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    await expect(
      decideCorrection(ctx(second, at(90)), reqMine.id, { decision: "approve", reason: "Confirmed" }),
    ).resolves.toHaveProperty("request.status", "approved");
  });

  it("a superuser can appoint and remove another superuser, with a reason", async () => {
    const president = await makeSuperuser();
    const vp = await makeUser({ name: "Vice president" });
    await setSuperuser(ctx(president, at(10)), vp.id, { value: true, reason: "Continuity" });
    expect((await loadAccess(db, vp.id)).superuser).toBe(true);
    await setSuperuser(ctx(president, at(20)), vp.id, { value: false, reason: "Back to normal" });
    expect((await loadAccess(db, vp.id)).superuser).toBe(false);
  });

  it("never lets the last active superuser be removed or deactivated", async () => {
    const president = await makeSuperuser("Only one");
    await db
      .transaction(async (tx) => {
        await tx
          .update(user)
          .set({ active: false })
          .where(and(eq(user.isSuperuser, true), sql`${user.id} <> ${president.id}`));
        await expect(assertAnotherSuperuser(tx, president.id)).rejects.toMatchObject({ code: "FORBIDDEN" });
        tx.rollback();
      })
      .catch((err) => {
        if ((err as Error).message !== "Rollback") throw err;
      });
    const admin = await makeAdmin();
    await expect(updateUser(ctx(admin, at(10)), admin.id, { active: false, reason: "Leaving" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});
