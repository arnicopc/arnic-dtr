import type { ErrorCode } from "./errors";
import { fail } from "./errors";
import { canAnywhere, canViewPage, holdsAnyPermission, type Access } from "./access";
import type { OversightPage, Permission } from "@/lib/permissions-catalogue";

export type Role = "employee" | "manager" | "admin";

export type ActorFacts = {
  id: string;
  role: Role;
  isLeadEligible: boolean;
  tempVerifierEligible: boolean;
  active: boolean;
};

export type PolicyResult = { ok: true } | { ok: false; code: ErrorCode; message: string };

const allow: PolicyResult = { ok: true };
const deny = (code: ErrorCode, message: string): PolicyResult => ({
  ok: false,
  code,
  message,
});

export function enforce(result: PolicyResult): void {
  if (!result.ok) fail(result.code, result.message);
}

/** Anyone who can do more than record their own attendance must use two-factor sign-in. */
export function requiresTwoFactor(a: Pick<ActorFacts, "role" | "isLeadEligible">, access: Access): boolean {
  return a.role !== "employee" || a.isLeadEligible || holdsAnyPermission(access);
}

/** Turns a permission check into a policy result. */
export function permitted(allowed: boolean, message = "You don't have permission to do this here."): PolicyResult {
  return allowed ? allow : deny("FORBIDDEN", message);
}

export function canAssignDuty(
  a: ActorFacts,
  allowed: boolean,
  lead: Pick<ActorFacts, "id" | "isLeadEligible" | "active">,
  isException: boolean,
): PolicyResult {
  const scope = permitted(allowed);
  if (!scope.ok) return scope;
  if (!lead.active || !lead.isLeadEligible) return deny("NOT_ELIGIBLE", "This person is not eligible to lead.");
  if (isException && lead.id === a.id) {
    return deny("SELF_APPROVAL", "You cannot create an exception duty assignment for yourself.");
  }
  return allow;
}

export type VerifyContext = {
  verifierId: string;
  authorityType: "duty" | "temporary" | "manager" | "store_device";
  employeeId: string;
  employeeIsLeadOnDuty: boolean;
};

/** Whether a verifier's session may verify this employee. */
export function canVerify(c: VerifyContext): PolicyResult {
  if (c.verifierId === c.employeeId) return deny("SELF_VERIFY", "You cannot verify your own attendance.");
  if (c.authorityType === "temporary" && c.employeeIsLeadOnDuty) {
    return deny("POLICY_DENIED", "A Lead on Duty must be verified by another lead or a manager.");
  }
  return allow;
}

export type GrantDecisionContext = {
  actor: ActorFacts;
  granteeId: string;
  actorIsOnDutyLeadHere: boolean;
  /** Holds temp.manage for the workplace. */
  actorCanManageTemp: boolean;
  actorHoldsActiveTempGrant: boolean;
};

export function canDecideGrant(c: GrantDecisionContext): PolicyResult {
  if (c.actor.id === c.granteeId) return deny("SELF_APPROVAL", "You cannot approve your own authority.");
  if (c.actorHoldsActiveTempGrant && !c.actorIsOnDutyLeadHere && !c.actorCanManageTemp) {
    return deny("FORBIDDEN", "Temporary verifiers cannot grant authority.");
  }
  if (c.actorCanManageTemp || c.actorIsOnDutyLeadHere) return allow;
  return deny("FORBIDDEN", "Only the Lead on Duty here or someone who manages temporary authority can decide.");
}

export function canDirectGrant(actor: ActorFacts, granteeId: string, allowed: boolean): PolicyResult {
  if (actor.id === granteeId) return deny("SELF_APPROVAL", "You cannot grant authority to yourself.");
  return permitted(allowed);
}

export type RevokeContext = {
  actor: ActorFacts;
  grant: {
    granteeId: string;
    decidedBy: string | null;
    originalLeadId: string | null;
  };
  actorCanManageTemp: boolean;
};

export function canRevokeGrant(c: RevokeContext): PolicyResult {
  if (c.actorCanManageTemp) return allow;
  if (c.grant.decidedBy === c.actor.id || c.grant.originalLeadId === c.actor.id) return allow;
  return deny(
    "FORBIDDEN",
    "Only the approver, the original lead or someone who manages temporary authority can revoke this.",
  );
}

export function canResolveFlag(
  actor: ActorFacts,
  flag: { employeeId: string; raisedBy: string | null },
  allowed: boolean,
): PolicyResult {
  const scope = permitted(allowed);
  if (!scope.ok) return scope;
  if (flag.employeeId === actor.id) return deny("SELF_APPROVAL", "You cannot resolve a flag on your own attendance.");
  if (flag.raisedBy === actor.id) return deny("SELF_APPROVAL", "You cannot resolve a flag you raised.");
  return allow;
}

export function canDecideCorrection(
  actor: ActorFacts,
  request: { employeeId: string },
  allowed: boolean,
): PolicyResult {
  const scope = permitted(allowed);
  if (!scope.ok) return scope;
  if (request.employeeId === actor.id) {
    return deny("SELF_APPROVAL", "You cannot decide your own correction request.");
  }
  return allow;
}

export function canViewEvidence(actor: ActorFacts, employeeId: string, allowed: boolean): PolicyResult {
  if (actor.id === employeeId) return allow;
  return permitted(allowed);
}

/** Only superusers hand out or take away access, and never on their own account. */
export function canChangeAccess(actor: ActorFacts, access: Access, targetUserId: string): PolicyResult {
  if (!access.superuser) return deny("FORBIDDEN", "Only a superuser can change access.");
  if (actor.id === targetUserId) return deny("SELF_APPROVAL", "You cannot change your own access.");
  return allow;
}

export type NavItem = {
  href: string;
  label: string;
  icon: string;
  section?: string;
};

export function mobileNav(a: Pick<ActorFacts, "isLeadEligible">, canVerifyNow: boolean, access: Access): NavItem[] {
  const items: NavItem[] = [
    { href: "/", label: "Home", icon: "home" },
    { href: "/scan-help", label: "Scan help", icon: "scan" },
    { href: "/history", label: "History", icon: "history" },
  ];
  if (canVerifyNow || a.isLeadEligible || canAnywhere(access, "sessions.verify")) {
    items.push({ href: "/verify", label: "Verify", icon: "qr" });
  }
  items.push({ href: "/profile", label: "Profile", icon: "user" });
  return items;
}

/** Back-office navigation built from what the person may see. */
export function consoleNav(access: Access): NavItem[] {
  const items: NavItem[] = [];
  const pages: [OversightPage, NavItem][] = [
    ["flags", { href: "/console/flags", label: "Flags", icon: "flag", section: "Review" }],
    ["corrections", { href: "/console/corrections", label: "Corrections", icon: "pencil", section: "Review" }],
    ["shifts", { href: "/console/open-shifts", label: "Long shifts", icon: "clock", section: "Review" }],
    ["duty", { href: "/console/duty", label: "Duty schedule", icon: "calendar", section: "Operations" }],
    [
      "temp",
      { href: "/console/temp-authority", label: "Temporary authority", icon: "userClock", section: "Operations" },
    ],
    [
      "report",
      { href: "/console/reports/temporary", label: "Temp verifier report", icon: "report", section: "Reports" },
    ],
  ];
  const visible = pages.filter(([page]) => canViewPage(access, page)).map(([, item]) => item);
  if (canAnywhere(access, "store_devices.manage")) {
    const at = visible.findIndex((i) => i.section === "Reports");
    visible.splice(at === -1 ? visible.length : at, 0, {
      href: "/console/store-devices",
      label: "Store devices",
      icon: "monitor",
      section: "Operations",
    });
  }
  if (canAnywhere(access, "devices.approve")) {
    visible.splice(Math.min(2, visible.length), 0, {
      href: "/console/phone-requests",
      label: "Phone requests",
      icon: "smartphone",
      section: "Review",
    });
  }
  if (visible.length)
    items.push({ href: "/console", label: "Overview", icon: "dashboard", section: "Review" }, ...visible);
  const scheduling: [boolean, NavItem][] = [
    [
      canViewPage(access, "timesheets"),
      { href: "/console/timesheets", label: "Timesheets", icon: "timesheet", section: "Scheduling" },
    ],
    [
      canViewPage(access, "schedules"),
      { href: "/console/schedules", label: "Work schedules", icon: "calendarDays", section: "Scheduling" },
    ],
    [
      canViewPage(access, "schedules") || canAnywhere(access, "payroll.configure"),
      { href: "/console/holidays", label: "Holidays", icon: "holiday", section: "Scheduling" },
    ],
    [
      canViewPage(access, "overtime"),
      { href: "/console/overtime", label: "Overtime", icon: "overtime", section: "Scheduling" },
    ],
    [canViewPage(access, "leave"), { href: "/console/leave", label: "Leave", icon: "leave", section: "Scheduling" }],
  ];
  for (const [show, item] of scheduling) if (show) items.push(item);
  const payrollStaff =
    canAnywhere(access, "payroll.configure") ||
    canAnywhere(access, "payroll.prepare") ||
    canAnywhere(access, "payroll.approve");
  const payroll: [boolean, NavItem][] = [
    [
      canAnywhere(access, "payroll.prepare") || canAnywhere(access, "payroll.approve"),
      { href: "/console/payroll/runs", label: "Payroll runs", icon: "banknote", section: "Payroll" },
    ],
    [
      canAnywhere(access, "payroll.employees"),
      { href: "/console/payroll/employees", label: "Pay records", icon: "wallet", section: "Payroll" },
    ],
    [
      canAnywhere(access, "payroll.employees"),
      {
        href: "/console/payroll/opening-balances",
        label: "Totals before go-live",
        icon: "sigma",
        section: "Payroll",
      },
    ],
    [payrollStaff, { href: "/console/payroll/reports", label: "Payroll reports", icon: "report", section: "Payroll" }],
    [
      payrollStaff,
      { href: "/console/payroll/schedule", label: "Pay schedule", icon: "calendarRange", section: "Payroll" },
    ],
    [
      payrollStaff,
      { href: "/console/payroll/settings", label: "Payroll settings", icon: "sliders", section: "Payroll" },
    ],
  ];
  for (const [show, item] of payroll) if (show) items.push(item);
  const admin: [Permission, NavItem][] = [
    ["users.manage", { href: "/console/admin/users", label: "Users", icon: "users", section: "Administration" }],
    [
      "workplaces.manage",
      { href: "/console/admin/workplaces", label: "Workplaces", icon: "building", section: "Administration" },
    ],
    [
      "settings.manage",
      { href: "/console/admin/settings", label: "Settings", icon: "settings", section: "Administration" },
    ],
    [
      "privacy.manage",
      { href: "/console/admin/privacy", label: "Privacy notices", icon: "shield", section: "Administration" },
    ],
  ];
  for (const [perm, item] of admin) if (canAnywhere(access, perm)) items.push(item);
  if (access.superuser || canAnywhere(access, "users.manage")) {
    items.push({ href: "/console/admin/access", label: "Who has access", icon: "key", section: "Administration" });
  }
  return items;
}

/** Where the person lands in the back office, or null if they have no back-office access. */
export function consoleHome(access: Access): string | null {
  return consoleNav(access)[0]?.href ?? null;
}
