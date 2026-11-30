import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import { auditLog, payRuleSets, payslips, statutoryTables } from "@/server/db/schema";
import { approveRun, computeRun, createRun, releaseRun, submitRun } from "@/server/services/payroll-runs";
import { compareWithOldSystem, payrollRegister, remittanceReport, taxReport } from "@/server/services/payroll-reports";
import { getPayslip, myPayslips } from "@/server/services/payslips";
import { addPayRate, savePayProfile } from "@/server/services/pay-records";
import { assignSchedule, createTemplate } from "@/server/services/schedules";
import { decideOvertime, fileOvertime } from "@/server/services/overtime";
import { decideCorrection, submitCorrection } from "@/server/services/review";
import { SEED_NOTE, SEED_RULES, SEED_STATUTORY } from "@/server/payroll/seed-tables";
import { wallTime } from "@/server/timesheets/dates";
import type { Actor } from "@/server/auth/actor";
import { ctx, grant, hours, makeUser, scanAndConfirm, scenario } from "../support/fixtures";

afterAll(() => closeDb());

/** 08:00:05 on Tuesday 6 March 2018 in Manila: a period no other test pays. */
const BASE = new Date(Date.UTC(2018, 2, 6, 0, 0, 5));
const rel = (s: number) => new Date(BASE.getTime() + s * 1000);
const local = (date: string, time: string) => wallTime(date, time, "Asia/Manila");
const LATER = local("2018-03-20", "10:00");
const DAY = "2018-03-06";

beforeAll(async () => {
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
});

describe("a full pay period, from QR scans to the employee's payslip", () => {
  let preparer: Actor;
  let approver: Actor;
  let maria: Actor;
  let jose: Actor;
  let runId: string;

  it("scans, overtime and a correction become a released payslip", async () => {
    const { workplace, manager, session } = await scenario(BASE);
    preparer = await grant(await makeUser({ name: "Preparer" }), ["payroll.prepare", "payroll.employees"], null);
    approver = await grant(await makeUser({ name: "Approver" }), ["payroll.approve"], null);
    maria = await makeUser({ name: "Maria", homeWorkplaceId: workplace.id });
    jose = await makeUser({ name: "Jose", homeWorkplaceId: workplace.id });
    const template = await createTemplate(ctx(manager, BASE), {
      name: "Mon–Sat 8–5",
      days: Array.from({ length: 7 }, (_, weekday) =>
        weekday === 0
          ? { weekday, isRestDay: true }
          : { weekday, isRestDay: false, startTime: "08:00", endTime: "17:00", breakMinutes: 60 },
      ),
    });
    for (const [person, code, separated] of [
      [maria, `M-${maria.id.slice(0, 6)}`, "2018-03-31"],
      [jose, `J-${jose.id.slice(0, 6)}`, "2018-03-10"],
    ] as const) {
      await savePayProfile(ctx(preparer, BASE), person.id, {
        employeeCode: code,
        firstName: person.name,
        lastName: "Reyes",
        // Employed only in March 2018, so the other payroll tests (2019) never include them.
        dateHired: "2018-03-01",
        dateSeparated: separated,
        taxStatus: "regular",
        paymentMethod: "cash",
        sss: "34-1234567-8",
        tin: "123-456-789",
        reason: "New hire",
      });
      await addPayRate(ctx(preparer, BASE), person.id, {
        dailyRate: "695",
        effectiveFrom: "2018-01-01",
        reason: "Start",
      });
      await assignSchedule(ctx(manager, BASE), {
        userId: person.id,
        scheduleId: template.id,
        effectiveFrom: "2018-03-01",
        reason: "Start",
      });
    }

    // Maria: scans in a minute late, stays for approved overtime, and her 6 PM clock-out is added by a correction
    // because the Lead on Duty's session ended at 5 PM.
    await scanAndConfirm(maria, session.id, rel(60));
    const ot = await fileOvertime(ctx(maria, rel(hours(8))), {
      workDate: DAY,
      startsAt: local(DAY, "17:00"),
      endsAt: local(DAY, "18:00"),
      reason: "Month-end count",
    });
    await decideOvertime(ctx(manager, rel(hours(8) + 60)), ot.id, { decision: "approve", reason: "Needed" });
    const fix = await submitCorrection(ctx(maria, rel(hours(11))), {
      kind: "add_missing",
      eventType: "clock_out",
      effectiveAt: local(DAY, "18:00"),
      workplaceId: workplace.id,
      reason: "No verifier left after 5 PM",
    });
    await decideCorrection(ctx(manager, rel(hours(11) + 60)), fix.id, { decision: "approve", reason: "Confirmed" });
    // Jose: a normal day, then he leaves the company on the 10th.
    await scanAndConfirm(jose, session.id, rel(0));
    await scanAndConfirm(jose, session.id, rel(hours(9) - 60));

    const run = await createRun(ctx(preparer, LATER), { kind: "regular", startsOn: "2018-03-01" });
    runId = run.id;
    const computed = await computeRun(ctx(preparer, LATER), run.id);
    expect(computed.issues).toEqual([]);
    await submitRun(ctx(preparer, LATER), run.id);
    await approveRun(ctx(approver, LATER), run.id);
    await releaseRun(ctx(approver, LATER), run.id);

    const [mine] = await myPayslips(ctx(maria, LATER));
    const slip = await getPayslip(ctx(maria, LATER), mine.id);
    const line = (code: string) => slip.lines.find((l) => l.code === code);
    expect(line("basic")).toMatchObject({ quantity: 1, amountCentavos: 69500 });
    expect(line("late")).toMatchObject({ quantity: 1, amountCentavos: 145 });
    expect(line("ot_ordinary")).toMatchObject({ quantity: 1, amountCentavos: 10859 });
    expect(slip.totals.grossCentavos).toBe(69500 + 10859);
    expect(slip.daily.find((d) => d.date === DAY)).toMatchObject({
      regularMinutes: 479,
      lateMinutes: 1,
      overtimeMinutes: 60,
    });

    const [joseSlip] = await db
      .select()
      .from(payslips)
      .where(and(eq(payslips.runId, run.id), eq(payslips.userId, jose.id)));
    expect((joseSlip.inputs as { yearEnd: boolean }).yearEnd).toBe(true);
    expect(joseSlip.warnings).toContain("Separated during this period: this is their last regular payslip.");
  });

  it("the register's columns and totals add up to the payslips", async () => {
    const reg = await payrollRegister(ctx(preparer, LATER), runId);
    const slips = await db.select().from(payslips).where(eq(payslips.runId, runId));
    expect(reg.totals.netCentavos).toBe(slips.reduce((s, p) => s + p.netCentavos, 0));
    expect(reg.totals.grossCentavos).toBe(slips.reduce((s, p) => s + p.grossCentavos, 0));
    for (const r of reg.rows) {
      const earn = reg.columns.filter((c) => c.section === "earning").reduce((s, c) => s + r.amounts[c.key], 0);
      const ded = reg.columns.filter((c) => c.section === "deduction").reduce((s, c) => s + r.amounts[c.key], 0);
      expect(earn).toBe(r.grossCentavos);
      expect(ded).toBe(r.deductionsCentavos);
    }
    const plain = await makeUser();
    await expect(payrollRegister(ctx(plain, LATER), runId)).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("contribution and tax reports mask numbers on screen and audit full-number downloads (spec scenario)", async () => {
    const screen = await remittanceReport(ctx(preparer, LATER), "2018-03", { fullNumbers: false });
    const row = screen.rows.find((r) => r.userId === maria.id)!;
    expect(row.numbers?.sss).toBe("•••• 5678");
    expect(row.sssEe).toBeGreaterThan(0);
    const before = await db.select().from(auditLog).where(eq(auditLog.action, "report.download_remittance"));
    const full = await remittanceReport(ctx(preparer, LATER), "2018-03", { fullNumbers: true });
    expect(full.rows.find((r) => r.userId === maria.id)!.numbers?.sss).toBe("34-1234567-8");
    const after = await db.select().from(auditLog).where(eq(auditLog.action, "report.download_remittance"));
    expect(after.length).toBe(before.length + 1);

    const tax = await taxReport(ctx(preparer, LATER), "2018-03", { fullNumbers: true });
    expect(tax.rows.find((r) => r.userId === maria.id)).toMatchObject({ tin: "123-456-789", taxCentavos: 0 });
  });

  it("compares the run with the old system's payroll for the parallel run", async () => {
    const reg = await payrollRegister(ctx(preparer, LATER), runId);
    const m = reg.rows.find((r) => r.userId === maria.id)!;
    const j = reg.rows.find((r) => r.userId === jose.id)!;
    const csv = [
      "EmployeeCode,Gross,Net",
      `${m.employeeCode},${(m.grossCentavos / 100).toFixed(2)},${(m.netCentavos / 100).toFixed(2)}`,
      `${j.employeeCode},${(j.grossCentavos / 100).toFixed(2)},${((j.netCentavos + 100) / 100).toFixed(2)}`,
      "NOBODY,100,100",
    ].join("\n");
    const result = await compareWithOldSystem(ctx(preparer, LATER), runId, csv);
    expect(result.fields.map((f) => f.field)).toEqual(["gross", "net"]);
    expect(result.rows.find((r) => r.code === m.employeeCode)?.matches).toBe(true);
    expect(result.rows.find((r) => r.code === j.employeeCode)?.values.find((v) => v.field === "net")?.difference).toBe(
      -100,
    );
    expect(result.summary).toMatchObject({ matching: 1, different: 1, notInRun: 1 });
    await expect(compareWithOldSystem(ctx(preparer, LATER), runId, "Name,Net\nA,1")).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });
});
