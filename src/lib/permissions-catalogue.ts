/** The fixed permission catalogue. Shared by the database schema, the server and the UI. */
export const PERMISSIONS = {
  "oversight.view": {
    label: "View oversight pages",
    help: "Flags, corrections, long shifts, duty schedule, temporary authority, the report, work schedules, overtime requests and timesheets, read-only. No pay information.",
    group: "Oversight",
    orgWide: false,
  },
  "flags.decide": {
    label: "Decide flags",
    help: "Raise flags and uphold or dismiss them.",
    group: "Decisions",
    orgWide: false,
  },
  "corrections.decide": {
    label: "Decide corrections",
    help: "Approve or reject correction requests.",
    group: "Decisions",
    orgWide: false,
  },
  "evidence.view": {
    label: "View evidence",
    help: "Open exact location, IP and device details. Every view is audited.",
    group: "Decisions",
    orgWide: false,
  },
  "devices.approve": {
    label: "Approve phone changes",
    help: "See employees' registered phones, approve or reject requests to use a new phone, and remove a registration.",
    group: "Decisions",
    orgWide: false,
  },
  "duty.manage": {
    label: "Manage duty schedule",
    help: "Create and cancel duty assignments, including exceptions.",
    group: "Operations",
    orgWide: false,
  },
  "temp.manage": {
    label: "Manage temporary authority",
    help: "Approve, reject, grant and revoke temporary verifiers.",
    group: "Operations",
    orgWide: false,
  },
  "sessions.verify": {
    label: "Verify attendance",
    help: "Start a verification session and show a QR code at any time.",
    group: "Operations",
    orgWide: false,
  },
  "store_devices.manage": {
    label: "Manage store devices",
    help: "Create store devices, set up a store's computer to show the QR code, and unpair or disable them.",
    group: "Operations",
    orgWide: false,
  },
  "schedules.manage": {
    label: "Manage work schedules",
    help: "Schedule templates, schedule assignments and one-day changes for employees based here, and local holidays.",
    group: "Scheduling",
    orgWide: false,
  },
  "overtime.decide": {
    label: "Decide overtime",
    help: "Approve or reject overtime and rest-day work requests, and file them for employees.",
    group: "Scheduling",
    orgWide: false,
  },
  "leave.manage": {
    label: "Manage leave",
    help: "Record and cancel leave, set yearly leave credits, and see leave balances.",
    group: "Scheduling",
    orgWide: false,
  },
  "users.manage": {
    label: "Manage users",
    help: "Create, edit and deactivate accounts. Does not include granting permissions.",
    group: "Administration",
    orgWide: true,
  },
  "workplaces.manage": {
    label: "Manage workplaces",
    help: "Create and edit workplaces and geofences.",
    group: "Administration",
    orgWide: true,
  },
  "settings.manage": {
    label: "Manage settings",
    help: "Change system settings.",
    group: "Administration",
    orgWide: true,
  },
  "privacy.manage": {
    label: "Manage privacy notices",
    help: "Publish new privacy notice versions.",
    group: "Administration",
    orgWide: true,
  },
  "payroll.employees": {
    label: "Manage pay records",
    help: "Pay profiles, daily rates, departments, loans, and revealing government and bank numbers.",
    group: "Payroll",
    orgWide: true,
  },
  "payroll.prepare": {
    label: "Prepare payroll",
    help: "Create, compute and submit payroll runs, add adjustments, and download payroll reports.",
    group: "Payroll",
    orgWide: true,
  },
  "payroll.approve": {
    label: "Approve payroll",
    help: "Approve, return and release payroll runs prepared by someone else.",
    group: "Payroll",
    orgWide: true,
  },
  "payroll.configure": {
    label: "Configure payroll",
    help: "National holidays, pay schedule, premium pay rules, contribution and tax tables, payroll settings.",
    group: "Payroll",
    orgWide: true,
  },
} as const;

export type Permission = keyof typeof PERMISSIONS;

export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as Permission[];

export const ORG_WIDE_PERMISSIONS = PERMISSION_KEYS.filter((p) => PERMISSIONS[p].orgWide);

export const PERMISSION_GROUPS = [
  "Oversight",
  "Decisions",
  "Operations",
  "Scheduling",
  "Administration",
  "Payroll",
] as const;

/** Permissions a manager needs to run their team's schedules, overtime and leave. */
export const TEAM_SCHEDULING_PERMISSIONS = ["schedules.manage", "overtime.decide", "leave.manage"] as const;

export const PRESETS = {
  manager: {
    label: "Manager",
    help: "Decisions, operations, schedules, overtime and leave at the chosen workplaces.",
    permissions: [
      "oversight.view",
      "flags.decide",
      "corrections.decide",
      "evidence.view",
      "devices.approve",
      "duty.manage",
      "temp.manage",
      "sessions.verify",
      "store_devices.manage",
      ...TEAM_SCHEDULING_PERMISSIONS,
    ],
  },
  payrollOfficer: {
    label: "Payroll officer",
    help: "Pay records and preparing payroll, for every workplace. Someone else approves.",
    permissions: ["payroll.employees", "payroll.prepare"],
  },
  executive: { label: "Executive", help: "See everything, decide nothing.", permissions: ["oversight.view"] },
  administrator: {
    label: "Administrator",
    help: "Accounts, workplaces, settings and privacy notices.",
    permissions: ["users.manage", "workplaces.manage", "settings.manage", "privacy.manage"],
  },
} as const satisfies Record<string, { label: string; help: string; permissions: readonly Permission[] }>;

export type PresetKey = keyof typeof PRESETS;

/** Oversight pages and the permissions that let someone see each one. */
export const PAGE_VIEW_PERMISSIONS = {
  flags: ["oversight.view", "flags.decide"],
  corrections: ["oversight.view", "corrections.decide"],
  shifts: ["oversight.view", "corrections.decide"],
  duty: ["oversight.view", "duty.manage"],
  temp: ["oversight.view", "temp.manage"],
  report: ["oversight.view", "temp.manage"],
  roster: ["oversight.view", "sessions.verify", "flags.decide"],
  schedules: ["oversight.view", "schedules.manage"],
  overtime: ["oversight.view", "overtime.decide"],
  leave: ["leave.manage", "payroll.employees"],
  timesheets: [
    "oversight.view",
    "schedules.manage",
    "overtime.decide",
    "leave.manage",
    "payroll.employees",
    "payroll.prepare",
    "payroll.approve",
  ],
} as const satisfies Record<string, readonly Permission[]>;

export type OversightPage = keyof typeof PAGE_VIEW_PERMISSIONS;
