import { describe, expect, it } from "vitest";
import {
  canAssignDuty,
  canChangeAccess,
  canDecideCorrection,
  canDecideGrant,
  canDirectGrant,
  canResolveFlag,
  canRevokeGrant,
  canVerify,
  canViewEvidence,
  consoleHome,
  consoleNav,
  mobileNav,
  permitted,
  requiresTwoFactor,
  type ActorFacts,
} from "@/server/policies";
import { can, canViewPage, NO_ACCESS, scopeOf, type Access } from "@/server/access";
import {
  ORG_WIDE_PERMISSIONS,
  PERMISSIONS,
  PRESETS,
  TEAM_SCHEDULING_PERMISSIONS,
  type Permission,
} from "@/lib/permissions-catalogue";

const person = (over: Partial<ActorFacts> = {}): ActorFacts => ({
  id: "u1",
  role: "employee",
  isLeadEligible: false,
  tempVerifierEligible: true,
  active: true,
  ...over,
});
const employee = person();
const lead = person({ id: "lead", isLeadEligible: true });
const manager = person({ id: "mgr", role: "manager" });

const access = (grants: [Permission, "all" | string[]][], superuser = false): Access => ({
  superuser,
  grants: new Map(grants.map(([p, s]) => [p, s === "all" ? "all" : new Set(s)])),
});
const SUPER = access([], true);
const MANAGER_A = access([
  ["oversight.view", ["A"]],
  ["flags.decide", ["A"]],
  ["corrections.decide", ["A"]],
  ["evidence.view", ["A"]],
  ["devices.approve", ["A"]],
  ["store_devices.manage", ["A"]],
  ["duty.manage", ["A"]],
  ["temp.manage", ["A"]],
  ["sessions.verify", ["A"]],
  ["schedules.manage", ["A"]],
  ["overtime.decide", ["A"]],
  ["leave.manage", ["A"]],
]);
const EXECUTIVE = access([["oversight.view", "all"]]);
const ADMINISTRATOR = access([
  ["users.manage", "all"],
  ["workplaces.manage", "all"],
  ["settings.manage", "all"],
  ["privacy.manage", "all"],
]);

describe("permission checks", () => {
  it("superusers can do everything everywhere", () => {
    expect(can(SUPER, "corrections.decide", "anywhere")).toBe(true);
    expect(can(SUPER, "settings.manage")).toBe(true);
    expect(scopeOf(SUPER, ["flags.decide"])).toBe("all");
  });
  it("scoped grants apply only at their workplaces", () => {
    expect(can(MANAGER_A, "flags.decide", "A")).toBe(true);
    expect(can(MANAGER_A, "flags.decide", "B")).toBe(false);
    expect(can(MANAGER_A, "settings.manage")).toBe(false);
  });
  it("all-workplace grants apply everywhere", () => {
    expect(can(EXECUTIVE, "oversight.view", "B")).toBe(true);
    expect(can(EXECUTIVE, "flags.decide", "B")).toBe(false);
  });
  it("decision permissions also let you see their pages", () => {
    const onlyDecide = access([["corrections.decide", ["A"]]]);
    expect(canViewPage(onlyDecide, "corrections")).toBe(true);
    expect(canViewPage(onlyDecide, "flags")).toBe(false);
  });
  it("no access means nothing", () => {
    expect(can(NO_ACCESS, "oversight.view", "A")).toBe(false);
  });
});

describe("two-factor requirement", () => {
  it("applies to leads, titled managers/admins and anyone holding a permission", () => {
    expect(requiresTwoFactor(employee, NO_ACCESS)).toBe(false);
    expect(requiresTwoFactor(employee, EXECUTIVE)).toBe(true);
    expect(requiresTwoFactor(employee, SUPER)).toBe(true);
    expect(requiresTwoFactor(lead, NO_ACCESS)).toBe(true);
    expect(requiresTwoFactor(manager, NO_ACCESS)).toBe(true);
  });
});

describe("duty assignment", () => {
  it("requires the permission and an eligible lead", () => {
    expect(canAssignDuty(manager, true, lead, false).ok).toBe(true);
    expect(canAssignDuty(manager, false, lead, false)).toMatchObject({ ok: false, code: "FORBIDDEN" });
    expect(canAssignDuty(manager, true, employee, false)).toMatchObject({ ok: false, code: "NOT_ELIGIBLE" });
  });
  it("forbids exception duty for oneself", () => {
    const leadManager = person({ id: "mgr", role: "manager", isLeadEligible: true });
    expect(canAssignDuty(leadManager, true, leadManager, true)).toMatchObject({ ok: false, code: "SELF_APPROVAL" });
  });
});

describe("verification", () => {
  it("never allows self-verification", () => {
    expect(
      canVerify({ verifierId: "a", authorityType: "duty", employeeId: "a", employeeIsLeadOnDuty: false }),
    ).toMatchObject({ code: "SELF_VERIFY" });
  });
  it("forbids temporary verifiers from verifying a Lead on Duty", () => {
    expect(
      canVerify({ verifierId: "t", authorityType: "temporary", employeeId: "l", employeeIsLeadOnDuty: true }),
    ).toMatchObject({ code: "POLICY_DENIED" });
    expect(
      canVerify({ verifierId: "m", authorityType: "manager", employeeId: "l", employeeIsLeadOnDuty: true }).ok,
    ).toBe(true);
  });
});

describe("temporary authority decisions", () => {
  const base = {
    granteeId: "g",
    actorIsOnDutyLeadHere: false,
    actorCanManageTemp: false,
    actorHoldsActiveTempGrant: false,
  };
  it("allows the on-duty lead or someone with temp.manage", () => {
    expect(canDecideGrant({ ...base, actor: lead, actorIsOnDutyLeadHere: true }).ok).toBe(true);
    expect(canDecideGrant({ ...base, actor: manager, actorCanManageTemp: true }).ok).toBe(true);
  });
  it("blocks off-duty leads, people without the permission, self and temporary verifiers", () => {
    expect(canDecideGrant({ ...base, actor: lead })).toMatchObject({ code: "FORBIDDEN" });
    expect(canDecideGrant({ ...base, actor: manager })).toMatchObject({ code: "FORBIDDEN" });
    expect(
      canDecideGrant({ ...base, actor: person({ id: "g", isLeadEligible: true }), actorIsOnDutyLeadHere: true }),
    ).toMatchObject({ code: "SELF_APPROVAL" });
    expect(canDecideGrant({ ...base, actor: employee, actorHoldsActiveTempGrant: true })).toMatchObject({
      code: "FORBIDDEN",
    });
  });
  it("direct grants need the permission and never go to oneself", () => {
    expect(canDirectGrant(manager, "g", true).ok).toBe(true);
    expect(canDirectGrant(manager, "mgr", true)).toMatchObject({ code: "SELF_APPROVAL" });
    expect(canDirectGrant(lead, "g", false)).toMatchObject({ code: "FORBIDDEN" });
  });
  it("revocation by approver, original lead or temp.manage holder", () => {
    const grant = { granteeId: "g", decidedBy: "lead", originalLeadId: "lead2" };
    expect(canRevokeGrant({ actor: lead, grant, actorCanManageTemp: false }).ok).toBe(true);
    expect(canRevokeGrant({ actor: person({ id: "lead2" }), grant, actorCanManageTemp: false }).ok).toBe(true);
    expect(canRevokeGrant({ actor: manager, grant, actorCanManageTemp: true }).ok).toBe(true);
    expect(canRevokeGrant({ actor: employee, grant, actorCanManageTemp: false }).ok).toBe(false);
  });
});

describe("review", () => {
  it("deciding flags needs the permission, never on your own attendance or a flag you raised", () => {
    expect(canResolveFlag(manager, { employeeId: "x", raisedBy: null }, true).ok).toBe(true);
    expect(canResolveFlag(manager, { employeeId: "mgr", raisedBy: null }, true)).toMatchObject({
      code: "SELF_APPROVAL",
    });
    expect(canResolveFlag(manager, { employeeId: "x", raisedBy: "mgr" }, true)).toMatchObject({
      code: "SELF_APPROVAL",
    });
    expect(canResolveFlag(manager, { employeeId: "x", raisedBy: null }, false)).toMatchObject({ code: "FORBIDDEN" });
  });
  it("corrections: permission required, never your own", () => {
    expect(canDecideCorrection(manager, { employeeId: "x" }, true).ok).toBe(true);
    expect(canDecideCorrection(manager, { employeeId: "mgr" }, true)).toMatchObject({ code: "SELF_APPROVAL" });
    expect(canDecideCorrection(manager, { employeeId: "x" }, false)).toMatchObject({ code: "FORBIDDEN" });
  });
  it("evidence is visible to the employee and permission holders only", () => {
    expect(canViewEvidence(employee, "u1", false).ok).toBe(true);
    expect(canViewEvidence(manager, "x", true).ok).toBe(true);
    expect(canViewEvidence(lead, "x", false).ok).toBe(false);
  });
  it("permitted turns a check into a result", () => {
    expect(permitted(true).ok).toBe(true);
    expect(permitted(false)).toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("access changes", () => {
  it("only superusers, never on their own account", () => {
    expect(canChangeAccess(manager, SUPER, "x").ok).toBe(true);
    expect(canChangeAccess(manager, SUPER, "mgr")).toMatchObject({ code: "SELF_APPROVAL" });
    expect(canChangeAccess(manager, ADMINISTRATOR, "x")).toMatchObject({ code: "FORBIDDEN" });
  });
});

describe("navigation", () => {
  it("shows Verify to people who can verify", () => {
    expect(mobileNav(employee, false, NO_ACCESS).map((i) => i.label)).toEqual([
      "Home",
      "Scan help",
      "History",
      "Profile",
    ]);
    expect(mobileNav(employee, true, NO_ACCESS).map((i) => i.label)).toContain("Verify");
    expect(mobileNav(lead, false, NO_ACCESS).map((i) => i.label)).toContain("Verify");
    expect(mobileNav(employee, false, MANAGER_A).map((i) => i.label)).toContain("Verify");
  });
  it("builds the back office from permissions", () => {
    expect(consoleNav(NO_ACCESS)).toEqual([]);
    expect(consoleHome(NO_ACCESS)).toBeNull();
    const exec = consoleNav(EXECUTIVE).map((i) => i.href);
    expect(exec).toContain("/console/flags");
    expect(exec.some((h) => h.includes("/admin"))).toBe(false);
    const admin = consoleNav(ADMINISTRATOR).map((i) => i.href);
    expect(admin).toContain("/console/admin/users");
    expect(admin).toContain("/console/admin/access");
    expect(admin).not.toContain("/console/flags");
    expect(consoleHome(ADMINISTRATOR)).toBe("/console/admin/users");
    const everything = consoleNav(SUPER).map((i) => i.href);
    expect(everything).toEqual(expect.arrayContaining(["/console", "/console/flags", "/console/admin/access"]));
    expect(consoleNav(MANAGER_A).map((i) => i.href)).toContain("/console/phone-requests");
    expect(exec).not.toContain("/console/phone-requests");
    expect(everything).toContain("/console/phone-requests");
    expect(consoleNav(MANAGER_A).map((i) => i.href)).toContain("/console/store-devices");
    expect(exec).not.toContain("/console/store-devices");
  });
  it("shows scheduling pages to managers, read-only ones to executives, and leave only to leave and pay staff", () => {
    const mgr = consoleNav(MANAGER_A).map((i) => i.href);
    expect(mgr).toEqual(
      expect.arrayContaining([
        "/console/timesheets",
        "/console/schedules",
        "/console/holidays",
        "/console/overtime",
        "/console/leave",
      ]),
    );
    const exec = consoleNav(EXECUTIVE).map((i) => i.href);
    expect(exec).toEqual(expect.arrayContaining(["/console/timesheets", "/console/schedules", "/console/overtime"]));
    expect(exec).not.toContain("/console/leave");
    expect(consoleNav(ADMINISTRATOR).map((i) => i.href)).not.toContain("/console/timesheets");
    const payroll = consoleNav(access([["payroll.prepare", "all"]])).map((i) => i.href);
    expect(payroll).toContain("/console/timesheets");
    expect(payroll).not.toContain("/console/flags");
  });
  it("shows pay records only to payroll staff who manage them", () => {
    const officer = consoleNav(
      access([
        ["payroll.employees", "all"],
        ["payroll.prepare", "all"],
      ]),
    ).map((i) => i.href);
    expect(officer).toEqual(
      expect.arrayContaining([
        "/console/payroll/employees",
        "/console/payroll/runs",
        "/console/payroll/opening-balances",
        "/console/payroll/settings",
        "/console/payroll/schedule",
      ]),
    );
    const approver = consoleNav(access([["payroll.approve", "all"]])).map((i) => i.href);
    expect(approver).toContain("/console/payroll/runs");
    expect(approver).toContain("/console/payroll/settings");
    expect(approver).not.toContain("/console/payroll/employees");
    for (const who of [EXECUTIVE, MANAGER_A, ADMINISTRATOR]) {
      expect(consoleNav(who).some((i) => i.href.startsWith("/console/payroll"))).toBe(false);
    }
  });
});

describe("scheduling and payroll permissions", () => {
  it("payroll permissions are organisation-wide; scheduling permissions are per workplace", () => {
    for (const p of ["payroll.employees", "payroll.prepare", "payroll.approve", "payroll.configure"] as const) {
      expect(PERMISSIONS[p].orgWide).toBe(true);
      expect(ORG_WIDE_PERMISSIONS).toContain(p);
    }
    for (const p of TEAM_SCHEDULING_PERMISSIONS) expect(PERMISSIONS[p].orgWide).toBe(false);
  });

  it("the Manager preset runs the team's schedules, overtime and leave; the Payroll officer prepares but cannot approve", () => {
    expect(PRESETS.manager.permissions).toEqual(expect.arrayContaining([...TEAM_SCHEDULING_PERMISSIONS]));
    expect(PRESETS.payrollOfficer.permissions).toEqual(["payroll.employees", "payroll.prepare"]);
    expect(PRESETS.payrollOfficer.permissions).not.toContain("payroll.approve");
  });

  it("oversight view sees schedules, overtime and timesheets, but not leave or anything about pay", () => {
    expect(canViewPage(EXECUTIVE, "schedules")).toBe(true);
    expect(canViewPage(EXECUTIVE, "overtime")).toBe(true);
    expect(canViewPage(EXECUTIVE, "timesheets")).toBe(true);
    expect(canViewPage(EXECUTIVE, "leave")).toBe(false);
    for (const p of ["payroll.employees", "payroll.prepare", "payroll.approve", "payroll.configure"] as const) {
      expect(can(EXECUTIVE, p)).toBe(false);
    }
  });

  it("scheduling permissions stay inside their workplaces", () => {
    expect(can(MANAGER_A, "schedules.manage", "A")).toBe(true);
    expect(can(MANAGER_A, "schedules.manage", "B")).toBe(false);
    expect(scopeOf(MANAGER_A, ["overtime.decide"])).toEqual(new Set(["A"]));
  });
});
