import { readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb } from "@/server/db";
import type { Actor } from "@/server/auth/actor";
import type { ServiceCtx } from "@/server/services/context";
import { createUser, createWorkplace, listUsers, publishNotice, updateUser } from "@/server/services/admin";
import { createDutyAssignment } from "@/server/services/duty";
import { directGrant } from "@/server/services/temp-authority";
import {
  decideCorrection,
  flagEvent,
  listFlags,
  resolveFlag,
  submitCorrection,
  viewEvidence,
} from "@/server/services/review";
import { startSession } from "@/server/services/sessions";
import { createStoreDevice, listStoreDevices } from "@/server/services/store-devices";
import {
  decidePhoneRequest,
  listPhoneRequests,
  removePhoneRegistration,
  requestPhoneChange,
} from "@/server/services/device-registrations";
import { sessionRoster } from "@/server/services/views";
import {
  at,
  AT_OFFICE,
  ctx,
  makeAdmin,
  makeManager,
  makeSuperuser,
  makeUser,
  scanAndConfirm,
  scenario,
} from "../support/fixtures";

afterAll(() => closeDb());

const API_ROOT = join(process.cwd(), "src/app/api");

function routeFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) return routeFiles(full);
    return name === "route.ts" ? [full] : [];
  });
}

describe("every API route requires authentication", () => {
  const files = routeFiles(API_ROOT).filter((f) => !f.includes("/auth/"));

  it("finds the route handlers", () => {
    expect(files.length).toBeGreaterThan(40);
  });

  it.each(files.map((f) => [relative(API_ROOT, f), f]))("%s → 401 without a session", async (_name, file) => {
    const mod = (await import(file)) as Record<
      string,
      (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>
    >;
    const methods = ["GET", "POST", "PUT", "PATCH", "DELETE"].filter((m) => typeof mod[m] === "function");
    expect(methods.length).toBeGreaterThan(0);
    for (const method of methods) {
      const req = new Request("http://localhost:3000/api/test", {
        method,
        headers: { "content-type": "application/json" },
        body: method === "GET" ? undefined : "{}",
      });
      const res = await mod[method](req, {
        params: Promise.resolve({ id: "00000000-0000-0000-0000-000000000000", key: "cooldown_s" }),
      });
      expect(res.status, `${method} ${file}`).toBe(401);
      const body = (await res.json()) as { error: { code: string } };
      expect(body.error.code).toBe("UNAUTHENTICATED");
    }
  });
});

const ROLES = [
  "employee",
  "lead on duty",
  "off-duty lead",
  "manager in scope",
  "manager out of scope",
  "admin",
  "superuser",
] as const;
type RoleLabel = (typeof ROLES)[number];

async function cast() {
  const s = await scenario();
  const employee = await makeUser({ name: "Employee", homeWorkplaceId: s.workplace.id });
  const offDutyLead = await makeUser({ isLeadEligible: true, name: "Off-duty lead" });
  const outsideManager = await makeManager([]);
  const admin = await makeAdmin();
  const superuser = await makeSuperuser();
  const { event } = await scanAndConfirm(employee, s.session.id, at(60), { location: null });
  const [flag] = (await listFlags(ctx(s.manager, at(70)), { status: "open" })).rows.filter(
    (r) => r.flag.eventId === event.id,
  );
  const correction = await submitCorrection(ctx(employee, at(80)), {
    kind: "change_time",
    targetEventId: event.id,
    effectiveAt: at(30),
    reason: "Arrived earlier",
  });
  const actors: Record<RoleLabel, Actor> = {
    employee,
    "lead on duty": s.lead,
    "off-duty lead": offDutyLead,
    "manager in scope": s.manager,
    "manager out of scope": outsideManager,
    admin,
    superuser,
  };
  return { ...s, employee, offDutyLead, event, flag: flag.flag, correction, actors };
}

type Cast = Awaited<ReturnType<typeof cast>>;
type Outcome = "ok" | "FORBIDDEN" | "NOT_FOUND" | "OUTSIDE_DUTY_WINDOW" | "ACTIVE_SESSION_EXISTS" | "SELF_APPROVAL";

/** Each operation lists who may do it; everyone else must be refused with the stated code (FORBIDDEN by default). */
const ops: {
  name: string;
  run: (c: ServiceCtx, x: Cast) => Promise<unknown>;
  expect: Partial<Record<RoleLabel, Outcome>>;
}[] = [
  {
    name: "create user",
    run: (c) =>
      createUser(c, {
        username: `u-${Math.random().toString(36).slice(2, 10)}`,
        name: "New Person",
        password: "long-enough-pass",
      }),
    expect: { admin: "ok", superuser: "ok" },
  },
  { name: "list users", run: (c) => listUsers(c), expect: { admin: "ok", superuser: "ok" } },
  {
    name: "update user",
    run: (c, x) => updateUser(c, x.employee.id, { name: "Renamed", reason: "Typo in name" }),
    expect: { admin: "ok", superuser: "ok" },
  },
  {
    name: "create workplace",
    run: (c) => createWorkplace(c, { name: "Annex", latitude: 14.5, longitude: 121 }),
    expect: { admin: "ok", superuser: "ok" },
  },
  {
    name: "publish privacy notice",
    run: (c) =>
      publishNotice(c, { version: `t-${Math.random().toString(36).slice(2, 8)}`, bodyMd: "Notice text. ".repeat(6) }),
    expect: { admin: "ok", superuser: "ok" },
  },
  {
    name: "create duty assignment",
    run: (c, x) =>
      createDutyAssignment(c, {
        leadId: x.offDutyLead.id,
        workplaceId: x.workplace.id,
        startsAt: at(3600),
        endsAt: at(7200),
      }),
    expect: { "manager in scope": "ok", superuser: "ok" },
  },
  {
    name: "grant temporary authority",
    run: (c, x) =>
      directGrant(c, { granteeId: x.employee.id, workplaceId: x.workplace.id, durationMinutes: 30, reason: "Cover" }),
    expect: { "manager in scope": "ok", employee: "SELF_APPROVAL", superuser: "ok" },
  },
  {
    name: "resolve flag",
    run: (c, x) => resolveFlag(c, x.flag.id, { decision: "dismissed", reason: "GPS drift indoors" }),
    expect: { "manager in scope": "ok", superuser: "ok" },
  },
  {
    name: "decide correction",
    run: (c, x) => decideCorrection(c, x.correction.id, { decision: "reject", reason: "No evidence" }),
    expect: { "manager in scope": "ok", superuser: "ok" },
  },
  {
    name: "view evidence",
    run: (c, x) => viewEvidence(c, x.event.id),
    expect: { "manager in scope": "ok", employee: "ok", superuser: "ok" },
  },
  {
    name: "view session roster",
    run: (c, x) => sessionRoster(c, x.session.id),
    expect: {
      "lead on duty": "ok",
      "manager in scope": "ok",
      employee: "NOT_FOUND",
      "off-duty lead": "NOT_FOUND",
      "manager out of scope": "NOT_FOUND",
      admin: "ok",
      superuser: "ok",
    },
  },
  {
    name: "flag an event",
    run: (c, x) => flagEvent(c, { eventId: x.event.id, note: "Check presence" }),
    expect: { "lead on duty": "ok", "manager in scope": "ok", superuser: "ok" },
  },
  {
    name: "start verification session",
    run: (c, x) => startSession(c, { workplaceId: x.workplace.id, location: AT_OFFICE }),
    expect: {
      "manager in scope": "ok",
      "lead on duty": "ACTIVE_SESSION_EXISTS",
      "off-duty lead": "OUTSIDE_DUTY_WINDOW",
      superuser: "ok",
    },
  },
  {
    name: "create store device",
    run: (c, x) => createStoreDevice(c, { workplaceId: x.workplace.id, name: "Counter laptop" }),
    expect: { "manager in scope": "ok", superuser: "ok" },
  },
  {
    name: "list store devices",
    run: (c) => listStoreDevices(c),
    expect: { "manager in scope": "ok", superuser: "ok" },
  },
  {
    name: "list phone requests",
    run: (c) => listPhoneRequests(c),
    expect: { "manager in scope": "ok", superuser: "ok" },
  },
  {
    name: "decide phone request",
    run: async (c, x) => {
      const { requestId } = await requestPhoneChange(
        ctx(x.employee, at(100), { deviceToken: `new-phone-${x.employee.id}-padding-to-32` }),
        { reason: "New phone" },
      );
      return decidePhoneRequest(c, requestId!, { decision: "approve" });
    },
    expect: { "manager in scope": "ok", employee: "SELF_APPROVAL", superuser: "ok" },
  },
  {
    name: "remove registered phone",
    run: (c, x) => removePhoneRegistration(c, x.employee.id, { reason: "Lost phone" }),
    expect: { "manager in scope": "ok", employee: "SELF_APPROVAL", superuser: "ok" },
  },
];

describe("role matrix for privileged operations", () => {
  it.each(ops.map((o) => [o.name, o] as const))("%s", async (_name, op) => {
    const expected: Record<string, string> = {};
    const actual: Record<string, string> = {};
    for (const role of ROLES) {
      const x = await cast();
      expected[role] = op.expect[role] ?? "FORBIDDEN";
      try {
        await op.run(ctx(x.actors[role], at(120)), x);
        actual[role] = "ok";
      } catch (err) {
        actual[role] = (err as { code?: string }).code ?? String(err);
      }
    }
    expect(actual).toEqual(expected);
  });
});
