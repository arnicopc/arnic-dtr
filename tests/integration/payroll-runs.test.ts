import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import {
  attendanceEvents,
  correctionRequests,
  payRuleSets,
  payrollRuns,
  payslipLines,
  payslips,
  recurringDeductions,
  statutoryTables,
} from "@/server/db/schema";
import {
  approveRun,
  cancelRun,
  computeRun,
  createRun,
  getRun,
  releaseRun,
  returnRun,
  submitRun,
} from "@/server/services/payroll-runs";
import { addAdjustment, addDeduction, decideAdjustment, deductionBalances } from "@/server/services/pay-deductions";
import { addScheduleVersion, changePayDate, payScheduleOverview } from "@/server/services/pay-schedule";
import { getPayslip, myPayslips } from "@/server/services/payslips";
import { addPayRate, savePayProfile } from "@/server/services/pay-records";
import { saveOpening } from "@/server/services/opening-balances";
import { assignSchedule, createTemplate } from "@/server/services/schedules";
import { yearToDate } from "@/server/payroll/ytd";
import { SEED_NOTE, SEED_RULES, SEED_STATUTORY } from "@/server/payroll/seed-tables";
import { wallTime } from "@/server/timesheets/dates";
import type { Actor } from "@/server/auth/actor";
import { ctx, grant, makeManager, makeUser, makeWorkplace } from "../support/fixtures";

afterAll(() => closeDb());

const P = (pesos: number) => Math.round(pesos * 100);
const at = (date: string, time = "12:00") => wallTime(date, time, "Asia/Manila");
/** Comfortably after every 2019 period used here. */
const LATER = at("2020-01-10");

let preparer: Actor;
let approver: Actor;
let manager: Actor;
let workplaceId: string;
let templateId: string;

beforeAll(async () => {
  // This file pays 2019 periods, so it adds rule and table versions from 2018; nothing else uses those years.
  await db
    .insert(payRuleSets)
    .values({ effectiveFrom: "2018-01-01", rules: SEED_RULES, sourceNote: SEED_NOTE })
    .onConflictDoNothing();
  for (const [kind, table] of Object.entries(SEED_STATUTORY)) {
    await db
      .insert(statutoryTables)
      .values({ kind: kind as keyof typeof SEED_STATUTORY, effectiveFrom: "2018-01-01", table, sourceNote: SEED_NOTE })
      .onConflictDoNothing();
  }
  // The preparer may also approve, but never a run they prepared or computed.
  preparer = await grant(
    await makeUser({ name: "Preparer" }),
    ["payroll.prepare", "payroll.employees", "payroll.approve"],
    null,
  );
  approver = await grant(await makeUser({ name: "Approver" }), ["payroll.approve"], null);
  const wp = await makeWorkplace();
  workplaceId = wp.id;
  manager = await makeManager([wp.id]);
  const t = await createTemplate(ctx(manager, LATER), {
    name: "Mon–Sat 8–5",
    days: Array.from({ length: 7 }, (_, weekday) =>
      weekday === 0
        ? { weekday, isRestDay: true }
        : { weekday, isRestDay: false, startTime: "08:00", endTime: "17:00", breakMinutes: 60 },
    ),
  });
  templateId = t.id;
});

async function employee(opts: {
  name: string;
  rate?: number;
  hired?: string;
  separated?: string | null;
  schedule?: boolean;
}) {
  const u = await makeUser({ name: opts.name, homeWorkplaceId: workplaceId });
  const hired = opts.hired ?? "2019-01-01";
  await savePayProfile(ctx(preparer, LATER), u.id, {
    employeeCode: `C-${u.id.slice(0, 8)}`,
    firstName: opts.name,
    lastName: "Test",
    dateHired: hired,
    dateSeparated: opts.separated ?? null,
    taxStatus: "regular",
    paymentMethod: "cash",
    reason: "Test employee",
  });
  await addPayRate(ctx(preparer, LATER), u.id, {
    dailyRate: String(opts.rate ?? 695),
    effectiveFrom: hired,
    reason: "Start",
  });
  if (opts.schedule !== false) {
    await assignSchedule(ctx(manager, LATER), {
      userId: u.id,
      scheduleId: templateId,
      effectiveFrom: hired,
      reason: "Start",
    });
  }
  return u;
}

/** Attendance recorded directly, 08:00–17:00 on each date. */
async function attend(u: Actor, dates: string[], hours: [string, string] = ["08:00", "17:00"]) {
  for (const d of dates) {
    for (const [type, time] of [
      ["clock_in", hours[0]],
      ["clock_out", hours[1]],
    ] as const) {
      await db.insert(attendanceEvents).values({
        employeeId: u.id,
        workplaceId,
        eventType: type,
        effectiveAt: at(d, time),
        recordedAt: at(d, time),
        source: "exception",
        verificationStatus: "unverified",
        exceptionReason: "Test attendance",
        createdBy: u.id,
      });
    }
  }
}

/** Monday–Saturday dates between two days of a month in 2019. */
function workDays(month: string, from: number, to: number) {
  const out: string[] = [];
  for (let d = from; d <= to; d++) {
    const date = `2019-${month}-${String(d).padStart(2, "0")}`;
    if (new Date(`${date}T12:00:00Z`).getUTCDay() !== 0) out.push(date);
  }
  return out;
}

async function payslipOf(runId: string, userId: string) {
  const [p] = await db
    .select()
    .from(payslips)
    .where(and(eq(payslips.runId, runId), eq(payslips.userId, userId)));
  const lines = p ? await db.select().from(payslipLines).where(eq(payslipLines.payslipId, p.id)) : [];
  return { ...p, lines };
}

async function releaseFully(startsOn: string) {
  const run = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn });
  await computeRun(ctx(preparer, LATER), run.id);
  await submitRun(ctx(preparer, LATER), run.id);
  await approveRun(ctx(approver, LATER), run.id);
  await releaseRun(ctx(approver, LATER), run.id);
  return run;
}

describe("payroll run lifecycle", () => {
  let ana: Actor;
  let firstRunId: string;

  it("computes, submits, approves (by someone else) and releases; employees see only released payslips", async () => {
    ana = await employee({ name: "Ana" });
    await attend(ana, workDays("01", 1, 15));
    const run = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2019-01-01" });
    firstRunId = run.id;
    expect(run).toMatchObject({ endsOn: "2019-01-15", payDate: "2019-01-15", status: "draft" });
    await expect(createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2019-01-01" })).rejects.toMatchObject({
      code: "INVALID_STATE",
    });

    const computed = await computeRun(ctx(preparer, LATER), run.id);
    expect(computed.status).toBe("computed");
    expect(computed.issues).toEqual([]);
    const slip = await payslipOf(run.id, ana.id);
    expect(slip.lines.find((l) => l.code === "basic")).toMatchObject({ quantity: 13, amountCentavos: P(9035) });
    expect(slip.lines.find((l) => l.code === "sss_ee")?.label).toBe("SSS employee (½ month)");

    await expect(getPayslip(ctx(ana, LATER), slip.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await submitRun(ctx(preparer, LATER), run.id);
    await expect(db.update(payslips).set({ netCentavos: 1 }).where(eq(payslips.id, slip.id))).rejects.toThrow();
    await expect(approveRun(ctx(preparer, LATER), run.id)).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    await approveRun(ctx(approver, LATER), run.id);
    await releaseRun(ctx(approver, LATER), run.id);

    const mine = await myPayslips(ctx(ana, LATER));
    expect(mine.map((m) => m.id)).toEqual([slip.id]);
    const view = await getPayslip(ctx(ana, LATER), slip.id);
    expect(view).toMatchObject({
      released: true,
      totals: { netCentavos: slip.netCentavos },
      employee: { fullName: "Test, Ana", taxStatus: "regular" },
    });
    expect(view.ytd.grossCentavos).toBe(slip.grossCentavos);
    const other = await makeUser();
    await expect(getPayslip(ctx(other, LATER), slip.id)).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(db.delete(payslipLines).where(eq(payslipLines.payslipId, slip.id))).rejects.toThrow();
    await expect(
      db.update(payrollRuns).set({ status: "computed" }).where(eq(payrollRuns.id, run.id)),
    ).rejects.toThrow();
  });

  it("the month's second payroll needs the first released, then settles the month's contributions", async () => {
    await attend(ana, workDays("01", 16, 31));
    const second = await releaseFully("2019-01-16");
    const first = await payslipOf(firstRunId, ana.id);
    const slip = await payslipOf(second.id, ana.id);
    // 13 + 14 days at ₱695 = ₱18,765 for January: SSS credit ₱19,000 → ₱950 for the month.
    const sss = (s: typeof slip) => s.lines.find((l) => l.code === "sss_ee")!.amountCentavos;
    expect(sss(first) + sss(slip)).toBe(P(950));
    expect(slip.lines.find((l) => l.code === "sss_ee")?.label).toBe("SSS employee (rest of the month)");
  });

  it("refuses an approver who prepared or computed the run, in the database too", async () => {
    const run = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2019-06-01" });
    await expect(
      db.update(payrollRuns).set({ approvedBy: preparer.id }).where(eq(payrollRuns.id, run.id)),
    ).rejects.toThrow();
    await expect(
      db.update(payrollRuns).set({ status: "released" }).where(eq(payrollRuns.id, run.id)),
    ).rejects.toThrow();
    await expect(db.delete(payrollRuns).where(eq(payrollRuns.id, run.id))).rejects.toThrow();
    await cancelRun(ctx(preparer, LATER), run.id, { reason: "Test only" });
    await expect(db.update(payrollRuns).set({ cancelReason: "x" }).where(eq(payrollRuns.id, run.id))).rejects.toThrow();
    const again = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2019-06-01" });
    expect(again.status).toBe("draft");
    await cancelRun(ctx(preparer, LATER), again.id, { reason: "Test only" });
  });
});

describe("retroactive differences", () => {
  it("proposes a paid day added after release, pays it when accepted, and doesn't propose it again", async () => {
    const ben = await employee({ name: "Ben", hired: "2019-07-01" });
    const days = workDays("07", 1, 15).filter((d) => d !== "2019-07-03");
    await attend(ben, days);
    await attend(ben, workDays("07", 16, 31));
    await releaseFully("2019-07-01");
    await releaseFully("2019-07-16");

    await attend(ben, ["2019-07-03"]);
    const aug = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2019-08-01" });
    await computeRun(ctx(preparer, LATER), aug.id);
    const proposal = (await getRun(ctx(preparer, LATER), aug.id)).retro.find((r) => r.userId === ben.id)!;
    expect(proposal).toMatchObject({
      amountCentavos: P(695),
      direction: "earning",
      status: "proposed",
      description: "Adjustment for Jul 1–Jul 15",
    });
    expect((await payslipOf(aug.id, ben.id)).lines.some((l) => l.code === "adjustment")).toBe(false);

    await expect(
      decideAdjustment(ctx(ben, LATER), proposal.id, { decision: "accept", reason: "Mine" }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    await decideAdjustment(ctx(preparer, LATER), proposal.id, {
      decision: "accept",
      reason: "Confirmed with the timesheet",
    });
    await computeRun(ctx(preparer, LATER), aug.id);
    expect((await payslipOf(aug.id, ben.id)).lines.find((l) => l.code === "adjustment")).toMatchObject({
      amountCentavos: P(695),
      taxable: true,
    });
    expect(
      (await getRun(ctx(preparer, LATER), aug.id)).retro.filter((r) => r.userId === ben.id && r.status === "proposed"),
    ).toEqual([]);
    await submitRun(ctx(preparer, LATER), aug.id);
    await approveRun(ctx(approver, LATER), aug.id);
    await releaseRun(ctx(approver, LATER), aug.id);

    const next = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2019-08-16" });
    await computeRun(ctx(preparer, LATER), next.id);
    expect((await getRun(ctx(preparer, LATER), next.id)).retro.filter((r) => r.userId === ben.id)).toEqual([]);
    await cancelRun(ctx(preparer, LATER), next.id, { reason: "Test only" });
  });
});

describe("blocking issues and returns", () => {
  it("lists what blocks submission: no schedule, open shift, pending correction, period not ended", async () => {
    const noSchedule = await employee({
      name: "Nosched",
      hired: "2019-03-01",
      separated: "2019-03-31",
      schedule: false,
    });
    const open = await employee({ name: "Openshift", hired: "2019-03-01", separated: "2019-03-31" });
    await db.insert(attendanceEvents).values({
      employeeId: open.id,
      workplaceId,
      eventType: "clock_in",
      effectiveAt: at("2019-03-04", "08:00"),
      recordedAt: at("2019-03-04", "08:00"),
      source: "exception",
      verificationStatus: "unverified",
      exceptionReason: "Test",
      createdBy: open.id,
    });
    await db.insert(correctionRequests).values({
      employeeId: open.id,
      workplaceId,
      kind: "add_missing",
      requestedEventType: "clock_out",
      requestedEffectiveAt: at("2019-03-04", "17:00"),
      reason: "Forgot",
    });
    const run = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2019-03-01" });
    const computed = await computeRun(ctx(preparer, at("2019-03-10")), run.id);
    const codes = (computed.issues as { code: string; userId?: string }[]).map(
      (i) => `${i.code}:${i.userId === noSchedule.id ? "nosched" : i.userId === open.id ? "open" : "-"}`,
    );
    expect(codes).toEqual(
      expect.arrayContaining(["not_ended:-", "no_schedule:nosched", "open_shift:open", "pending_correction:open"]),
    );
    await expect(submitRun(ctx(preparer, at("2019-03-10")), run.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    await cancelRun(ctx(preparer, LATER), run.id, { reason: "Test only" });
  });

  it("returns a submitted run when inputs change before approval, and on request with a reason", async () => {
    const cara = await employee({ name: "Cara", hired: "2019-04-01", separated: "2019-04-30" });
    await attend(cara, workDays("04", 1, 12));
    const run = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2019-04-01" });
    await computeRun(ctx(preparer, LATER), run.id);
    await submitRun(ctx(preparer, LATER), run.id);
    await attend(cara, ["2019-04-13"]);
    await expect(approveRun(ctx(approver, LATER), run.id)).rejects.toMatchObject({ code: "INVALID_STATE" });
    const [after] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, run.id));
    expect(after).toMatchObject({
      status: "computed",
      returnReason: expect.stringMatching(/changed after submission/),
    });

    await computeRun(ctx(preparer, LATER), run.id);
    await submitRun(ctx(preparer, LATER), run.id);
    await returnRun(ctx(approver, LATER), run.id, { reason: "Check Cara's last day" });
    const [returned] = await db.select().from(payrollRuns).where(eq(payrollRuns.id, run.id));
    expect(returned).toMatchObject({ status: "computed", returnReason: "Check Cara's last day" });
    await cancelRun(ctx(preparer, LATER), run.id, { reason: "Test only" });
  });
});

describe("loans and adjustments", () => {
  it("deducts a loan until paid, then marks it completed (spec scenario)", async () => {
    const dan = await employee({ name: "Dan", hired: "2019-05-01" });
    await attend(dan, workDays("05", 1, 31));
    await expect(
      addDeduction(ctx(dan, LATER), dan.id, {
        kind: "cash_advance",
        description: "Mine",
        principal: "800",
        perPeriod: "500",
        startsOn: "2019-05-01",
        reason: "x" + "yz",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    const loan = await addDeduction(ctx(preparer, LATER), dan.id, {
      kind: "cash_advance",
      description: "Cash advance",
      principal: "800",
      perPeriod: "500",
      startsOn: "2019-05-01",
      reason: "Advance in April",
    });
    await addAdjustment(ctx(preparer, LATER), dan.id, {
      periodStartsOn: "2019-05-01",
      direction: "earning",
      taxable: false,
      description: "Rice allowance",
      amount: "500",
      reason: "Monthly allowance",
    });
    await expect(
      addAdjustment(ctx(preparer, LATER), preparer.id, {
        periodStartsOn: "2019-05-01",
        direction: "earning",
        taxable: false,
        description: "Mine",
        amount: "1",
        reason: "Self",
      }),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL" });

    const may1 = await releaseFully("2019-05-01");
    const first = await payslipOf(may1.id, dan.id);
    expect(first.lines.find((l) => l.code === "loan")).toMatchObject({ amountCentavos: P(500) });
    expect(first.lines.find((l) => l.code === "adjustment")).toMatchObject({
      label: "Rice allowance",
      amountCentavos: P(500),
    });
    expect((await deductionBalances(db, [loan.id])).get(loan.id)).toBe(P(300));

    const may16 = await releaseFully("2019-05-16");
    expect((await payslipOf(may16.id, dan.id)).lines.find((l) => l.code === "loan")).toMatchObject({
      amountCentavos: P(300),
    });
    const [done] = await db.select().from(recurringDeductions).where(eq(recurringDeductions.id, loan.id));
    expect(done.status).toBe("completed");
    await expect(
      addAdjustment(ctx(preparer, LATER), dan.id, {
        periodStartsOn: "2019-05-16",
        direction: "earning",
        taxable: true,
        description: "Late",
        amount: "1",
        reason: "Too late",
      }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
  });
});

describe("year to date and the 13th month", () => {
  it("adds released payslips to the totals before go-live, and pays one-twelfth of the year's basic pay", async () => {
    const eva = await employee({ name: "Eva", hired: "2019-09-01" });
    await saveOpening(ctx(preparer, LATER), {
      userId: eva.id,
      year: 2019,
      throughDate: "2019-08-31",
      amounts: { grossCentavos: "10,000", taxableCentavos: "9000", basicFor13thCentavos: "9,000" },
      reason: "Old system",
    });
    await attend(eva, workDays("09", 1, 15));
    const sep = await releaseFully("2019-09-01");
    const slip = await payslipOf(sep.id, eva.id);
    const ytd = await yearToDate(db, eva.id, 2019);
    expect(ytd.grossCentavos).toBe(P(10000) + slip.grossCentavos);
    expect(ytd.basicCentavos).toBe(P(9000) + slip.basicCentavos);

    const run = await createRun(ctx(preparer, LATER), { kind: "thirteenth_month", year: 2019, payDate: "2019-12-20" });
    await computeRun(ctx(preparer, LATER), run.id);
    const thirteenth = await payslipOf(run.id, eva.id);
    expect(thirteenth.grossCentavos).toBe(Math.round((P(9000) + slip.basicCentavos) / 12));
    expect(thirteenth.lines[0]).toMatchObject({ code: "thirteenth_month", label: "13th-month pay 2019" });
    await cancelRun(ctx(preparer, LATER), run.id, { reason: "Test only" });
  });
});

describe("pay schedule", () => {
  it("only payroll configuration changes it; a change gets a transition period; pay dates move one period at a time", async () => {
    const configurer = await grant(await makeUser({ name: "Configurer" }), ["payroll.configure"], null);
    const lag = {
      payrolls: [
        { start: { day: 26, previousMonth: true }, end: { day: 10, previousMonth: false }, payDay: 15 },
        { start: { day: 11, previousMonth: false }, end: { day: 25, previousMonth: false }, payDay: "end" as const },
      ] as const,
      moveOffNonBankingDays: true,
    };
    const input = {
      effectiveFrom: "2031-12-26",
      schedule: { ...lag, payrolls: [...lag.payrolls] as [(typeof lag.payrolls)[0], (typeof lag.payrolls)[1]] },
      reason: "Processing time",
    };
    await expect(addScheduleVersion(ctx(preparer, LATER), input)).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(
      addScheduleVersion(ctx(configurer, LATER), { ...input, effectiveFrom: "2031-12-27" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    const { transition } = await addScheduleVersion(ctx(configurer, LATER), input);
    expect(transition).toMatchObject({ startsOn: "2031-12-16", endsOn: "2031-12-25", transition: true });
    const overview = await payScheduleOverview(ctx(configurer, LATER), "2031-12-01");
    const starts = overview.periods.map((p) => p.startsOn);
    const i = starts.indexOf("2031-12-01");
    expect(starts.slice(i, i + 4)).toEqual(["2031-12-01", "2031-12-16", "2031-12-26", "2032-01-11"]);

    await changePayDate(ctx(configurer, LATER), {
      periodStartsOn: "2019-10-16",
      payDate: "2019-10-25",
      reason: "Before the long weekend",
    });
    const run = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2019-10-16" });
    expect(run.payDate).toBe("2019-10-25");
    await expect(
      changePayDate(ctx(configurer, LATER), { periodStartsOn: "2019-10-16", payDate: "2019-10-30", reason: "Again" }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    await cancelRun(ctx(preparer, LATER), run.id, { reason: "Test only" });
  });
});
