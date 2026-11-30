import { and, eq } from "drizzle-orm";
import { afterAll, describe, expect, it } from "vitest";
import { closeDb, db } from "@/server/db";
import {
  auditLog,
  employeePayProfiles,
  payRates,
  payrollOpeningBalances,
  payRuleSets,
  statutoryTables,
} from "@/server/db/schema";
import {
  addPayRate,
  createDepartment,
  getPayRecord,
  listPayRecords,
  revealProtected,
  savePayProfile,
} from "@/server/services/pay-records";
import { currentOpening, listOpenings, saveOpening } from "@/server/services/opening-balances";
import { applyImport, previewImport } from "@/server/services/pay-import";
import { addPayTableVersion, listPayTables, updatePayrollSetting, versionsInForce } from "@/server/services/pay-tables";
import { leaveOverview } from "@/server/services/leave";
import { rateOn } from "@/server/payroll/rates";
import { parseCsv, parseLooseDate } from "@/server/payroll/csv";
import { SEED_SSS } from "@/server/payroll/seed-tables";
import { ctx, grant, makeManager, makeUser, makeWorkplace, T0 } from "../support/fixtures";

afterAll(() => closeDb());

const officer = async () =>
  grant(await makeUser({ name: "Payroll Officer" }), ["payroll.employees", "payroll.prepare"], null);

const profile = (over: Record<string, unknown> = {}) => ({
  employeeCode: `E${Math.random().toString(36).slice(2, 8)}`,
  firstName: "Minda",
  lastName: "Pagnas",
  dateHired: "2024-03-01",
  taxStatus: "regular" as const,
  paymentMethod: "cash" as const,
  reason: "New pay record",
  ...over,
});

const auditsFor = (entityId: string) => db.select().from(auditLog).where(eq(auditLog.entityId, entityId));

describe("pay profiles", () => {
  it("only payroll staff edit, never their own, and numbers are validated (spec scenarios)", async () => {
    const staff = await officer();
    const employee = await makeUser();
    const manager = await makeManager([(await makeWorkplace()).id]);
    await expect(savePayProfile(ctx(manager, T0), employee.id, profile())).rejects.toMatchObject({ code: "FORBIDDEN" });
    await expect(savePayProfile(ctx(staff, T0), staff.id, profile())).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    await expect(savePayProfile(ctx(staff, T0), employee.id, profile({ sss: "341234567" }))).rejects.toMatchObject({
      code: "VALIDATION",
      details: [{ path: "sss", message: "Use the format 34-1234567-8." }],
    });
    await expect(
      db.insert(employeePayProfiles).values({ ...profile(), userId: staff.id, updatedBy: staff.id }),
    ).rejects.toThrow();
  });

  it("encrypts numbers at rest, masks them everywhere, keeps leading zeros and audits reveals", async () => {
    const staff = await officer();
    const employee = await makeUser();
    const saved = await savePayProfile(
      ctx(staff, T0),
      employee.id,
      profile({ philhealth: "01-234567890-1", sss: "34-1234567-8", tin: "123-456-789" }),
    );
    expect(saved.protected).toMatchObject({
      philhealth: "•••• 8901",
      sss: "•••• 5678",
      tin: "•••• 6789",
      pagibig: null,
    });

    const [raw] = await db.select().from(employeePayProfiles).where(eq(employeePayProfiles.userId, employee.id));
    expect(raw.philhealthEnc!.toString("latin1")).not.toContain("012345678901");
    const audit = await auditsFor(employee.id);
    expect(JSON.stringify(audit)).not.toContain("012345678901");
    expect(audit[0].action).toBe("pay_profile.create");

    expect(await revealProtected(ctx(staff, T0), employee.id, "philhealth")).toEqual({
      field: "philhealth",
      value: "01-234567890-1",
    });
    expect(await revealProtected(ctx(employee, T0), employee.id, "sss")).toEqual({
      field: "sss",
      value: "34-1234567-8",
    });
    const other = await makeUser();
    await expect(revealProtected(ctx(other, T0), employee.id, "sss")).rejects.toMatchObject({ code: "FORBIDDEN" });
    const reveals = (await auditsFor(employee.id)).filter((a) => a.action === "pay_profile.reveal");
    expect(reveals.map((r) => (r.after as { field: string }).field).sort()).toEqual(["philhealth", "sss"]);

    // Leaving a number out keeps it; an empty string clears it.
    await savePayProfile(
      ctx(staff, T0),
      employee.id,
      profile({ employeeCode: saved.employeeCode, reason: "Designation" }),
    );
    expect((await getPayRecord(ctx(staff, T0), employee.id)).profile?.protected.philhealth).toBe("•••• 8901");
    await savePayProfile(
      ctx(staff, T0),
      employee.id,
      profile({ employeeCode: saved.employeeCode, tin: "", reason: "Wrong TIN" }),
    );
    expect((await getPayRecord(ctx(staff, T0), employee.id)).profile?.protected.tin).toBeNull();
  });

  it("needs a bank name and account for bank payment, and unique employee codes", async () => {
    const staff = await officer();
    const [a, b] = [await makeUser(), await makeUser()];
    await expect(
      savePayProfile(ctx(staff, T0), a.id, profile({ paymentMethod: "bank", bankName: "BDO" })),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await savePayProfile(
      ctx(staff, T0),
      a.id,
      profile({ employeeCode: "DUP-1", paymentMethod: "bank", bankName: "BDO", bank_account: "0012-3456-78" }),
    );
    await expect(savePayProfile(ctx(staff, T0), b.id, profile({ employeeCode: "dup-1" }))).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });
});

describe("daily rates", () => {
  it("are added from a date, never edited, and never set for yourself (spec scenarios)", async () => {
    const staff = await officer();
    const employee = await makeUser();
    await expect(
      addPayRate(ctx(staff, T0), employee.id, { dailyRate: "695", effectiveFrom: "2026-11-01", reason: "Start" }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    await savePayProfile(ctx(staff, T0), employee.id, profile());
    await addPayRate(ctx(staff, T0), employee.id, {
      dailyRate: "695.00",
      effectiveFrom: "2026-11-01",
      reason: "Start",
    });
    const raise = await addPayRate(ctx(staff, T0), employee.id, {
      dailyRate: "₱720",
      effectiveFrom: "2026-11-08",
      reason: "Raise",
    });
    await expect(
      addPayRate(ctx(staff, T0), employee.id, { dailyRate: "730", effectiveFrom: "2026-11-08", reason: "Again" }),
    ).rejects.toMatchObject({ code: "INVALID_STATE" });
    await expect(
      addPayRate(ctx(staff, T0), employee.id, { dailyRate: "abc", effectiveFrom: "2026-11-09", reason: "Typo" }),
    ).rejects.toMatchObject({ code: "VALIDATION" });
    await expect(
      addPayRate(ctx(staff, T0), staff.id, { dailyRate: "999", effectiveFrom: "2026-11-01", reason: "Mine" }),
    ).rejects.toMatchObject({ code: "SELF_APPROVAL" });
    await expect(db.update(payRates).set({ dailyRateCentavos: 1 }).where(eq(payRates.id, raise.id))).rejects.toThrow();
    await expect(db.delete(payRates).where(eq(payRates.id, raise.id))).rejects.toThrow();

    const rates = (await getPayRecord(ctx(staff, T0), employee.id)).rates;
    expect(rateOn(rates, "2026-11-07")).toBe(69500);
    expect(rateOn(rates, "2026-11-08")).toBe(72000);
    expect(rateOn(rates, "2026-10-31")).toBeNull();
  });

  it("the list shows what's missing before payroll", async () => {
    const staff = await officer();
    const fresh = await makeUser({ name: "Fresh Hire" });
    const row = (await listPayRecords(ctx(staff, T0))).find((r) => r.id === fresh.id)!;
    expect(row.missing).toEqual(["Pay profile", "Daily rate", "Work schedule"]);
    await createDepartment(ctx(staff, T0), { name: `Ops ${fresh.id.slice(0, 4)}` });
    await expect(createDepartment(ctx(staff, T0), { name: `OPS ${fresh.id.slice(0, 4)}` })).rejects.toMatchObject({
      code: "INVALID_STATE",
    });
  });
});

describe("totals before go-live", () => {
  it("keeps every entry as history, uses the latest, and refuses self-entry (spec scenario)", async () => {
    const staff = await officer();
    const employee = await makeUser();
    await savePayProfile(ctx(staff, T0), employee.id, profile());
    const base = {
      userId: employee.id,
      year: 2026,
      throughDate: "2026-10-31",
      amounts: { grossCentavos: "150,000", taxableCentavos: "140000", taxWithheldCentavos: "4,200" },
      reason: "From the old system",
    };
    await saveOpening(ctx(staff, T0), base);
    await saveOpening(ctx(staff, new Date(T0.getTime() + 60_000)), {
      ...base,
      amounts: { ...base.amounts, taxWithheldCentavos: "4250" },
      reason: "Accountant's correction",
    });
    const current = await currentOpening(db, employee.id, 2026);
    expect(current).toMatchObject({ grossCentavos: 15_000_000, taxWithheldCentavos: 425_000, sssEeCentavos: 0 });
    const history = await db
      .select()
      .from(payrollOpeningBalances)
      .where(and(eq(payrollOpeningBalances.userId, employee.id), eq(payrollOpeningBalances.year, 2026)));
    expect(history).toHaveLength(2);
    expect((await listOpenings(ctx(staff, T0), 2026)).find((r) => r.userId === employee.id)?.versions).toBe(2);
    expect((await auditsFor(`${employee.id}:2026`)).map((a) => a.action)).toEqual([
      "opening_balance.enter",
      "opening_balance.replace",
    ]);

    await expect(saveOpening(ctx(staff, T0), { ...base, userId: staff.id })).rejects.toMatchObject({
      code: "SELF_APPROVAL",
    });
    await expect(
      saveOpening(ctx(staff, T0), { ...base, amounts: { grossCentavos: "100", taxableCentavos: "200" } }),
    ).rejects.toMatchObject({ name: "ZodError" });
    await expect(saveOpening(ctx(staff, T0), { ...base, throughDate: "2025-12-31" })).rejects.toMatchObject({
      name: "ZodError",
    });
    await expect(
      db.update(payrollOpeningBalances).set({ grossCentavos: 1 }).where(eq(payrollOpeningBalances.userId, employee.id)),
    ).rejects.toThrow();
  });
});

describe("import from the previous system", () => {
  it("parses CSV and old-system dates", () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""\n\n')).toEqual([
      ["a", "b"],
      ["x, y", 'he said "hi"'],
    ]);
    expect(parseLooseDate("2023-11-25T00:00:00.000Z")).toBe("2023-11-25");
    expect(parseLooseDate("11/25/2023")).toBe("2023-11-25");
    expect(parseLooseDate("November 25, 2023")).toBe("2023-11-25");
    expect(parseLooseDate("Nov 25 2023")).toBe("2023-11-25");
    expect(parseLooseDate("2023-02-30")).toBeNull();
  });

  it("previews, then imports ready rows with rates from the go-live date (spec scenarios)", async () => {
    const staff = await officer();
    const byCode = await makeUser({ name: "By Code" });
    const byEmail = await makeUser({ name: "By Email" });
    const tag = byCode.id.slice(0, 6);
    const csv = [
      "EmployeeCode,FirstName,LastName,MiddleName,Department,Designation,DailyRate,DateHired,Birthday,SSS,Philhealth,HDMF,Email",
      `${byCode.username},Minda,Pagnas,Reyes,Sales ${tag},Sales Associate,695,2023-06-01,1990-02-14,3412345678,012345678901,12345678901,`,
      `X-${tag},Bea,Lim,,Sales ${tag},Cashier,"1,250.50",June 5 2024,,,,,${byEmail.username}@test.invalid`,
      `Z-${tag},Nobody,Here,,,,600,2024-01-01,,,,,nobody-${tag}@test.invalid`,
      `Z-${tag},Twice,Again,,,,600,2024-01-01,,,,,`,
      `,No,Code,,,,600,2024-01-01,,,,,`,
      `${staff.username},Payroll,Officer,,,,800,2024-01-01,,,,,`,
    ].join("\n");

    const preview = await previewImport(ctx(staff, T0), { csv });
    const status = Object.fromEntries(preview.rows.map((r) => [r.line, r.status]));
    expect(status).toEqual({ 2: "ready", 3: "ready", 4: "unmatched", 5: "invalid", 6: "invalid", 7: "self" });
    expect(preview.rows[0].needsFixing).toEqual([
      { field: "Pag-IBIG (HDMF) number", value: "12345678901", message: "Use the format 1234-5678-9012." },
    ]);
    expect(preview.rows[1].match).toMatchObject({ userId: byEmail.id, by: "email" });
    expect(preview.summary).toMatchObject({ ready: 2, unmatched: 1, invalid: 2, self: 1, needsFixing: 1 });
    expect(await db.select().from(employeePayProfiles).where(eq(employeePayProfiles.userId, byCode.id))).toHaveLength(
      0,
    );

    const result = await applyImport(ctx(staff, T0), { csv, effectiveFrom: "2026-11-16", reason: "Go-live import" });
    expect(result).toMatchObject({ profilesWritten: 2, ratesAdded: 2 });
    const a = await getPayRecord(ctx(staff, T0), byCode.id);
    expect(a.profile).toMatchObject({
      employeeCode: byCode.username,
      dateHired: "2023-06-01",
      birthDate: "1990-02-14",
      designation: "Sales Associate",
      protected: { sss: "•••• 5678", philhealth: "•••• 8901", pagibig: null },
    });
    expect(a.rates).toMatchObject([{ dailyRateCentavos: 69500, effectiveFrom: "2026-11-16" }]);
    expect((await getPayRecord(ctx(staff, T0), byEmail.id)).rates[0].dailyRateCentavos).toBe(125050);
    expect(await db.select().from(employeePayProfiles).where(eq(employeePayProfiles.userId, staff.id))).toHaveLength(0);

    const again = await applyImport(ctx(staff, T0), { csv, effectiveFrom: "2026-11-16", reason: "Re-run" });
    expect(again).toMatchObject({ ratesAdded: 0, skippedRates: [] });
    expect((await getPayRecord(ctx(staff, T0), byCode.id)).profile?.protected.sss).toBe("•••• 5678");
  });

  it("refuses files without the required columns, and people without payroll access", async () => {
    const staff = await officer();
    await expect(previewImport(ctx(staff, T0), { csv: "Name,Rate\nA,1" })).rejects.toMatchObject({
      code: "VALIDATION",
    });
    const plain = await makeUser();
    await expect(previewImport(ctx(plain, T0), { csv: "EmployeeCode\nA" })).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
  });
});

describe("premium pay rules and statutory tables", () => {
  it("seeded versions are in force; new versions apply from their date and are never edited (spec scenarios)", async () => {
    const before = await versionsInForce(db, "2026-11-15");
    expect(before.missing).toEqual([]);
    expect(before.sss?.data).toEqual(SEED_SSS);
    expect((await versionsInForce(db, "2017-12-31")).missing).toHaveLength(6);

    const configurer = await grant(await makeUser({ name: "Configurer" }), ["payroll.configure"], null);
    const staff = await officer();
    const version = {
      kind: "sss" as const,
      effectiveFrom: "2031-01-01",
      sourceNote: "Circular 2030-001",
      data: { ...SEED_SSS, eeBp: 550 },
    };
    await expect(addPayTableVersion(ctx(staff, T0), version)).rejects.toMatchObject({ code: "FORBIDDEN" });
    const row = await addPayTableVersion(ctx(configurer, T0), version);
    await expect(addPayTableVersion(ctx(configurer, T0), version)).rejects.toMatchObject({ code: "INVALID_STATE" });
    await expect(
      addPayTableVersion(ctx(configurer, T0), { ...version, effectiveFrom: "2031-02-01", data: { eeBp: "five" } }),
    ).rejects.toMatchObject({ name: "ZodError" });
    expect((await versionsInForce(db, "2030-12-31")).sss?.data.eeBp).toBe(500);
    expect((await versionsInForce(db, "2031-01-01")).sss?.data.eeBp).toBe(550);
    await expect(
      db.update(statutoryTables).set({ sourceNote: "x" }).where(eq(statutoryTables.id, row.id)),
    ).rejects.toThrow();
    await expect(db.delete(payRuleSets)).rejects.toThrow();

    const view = await listPayTables(ctx(staff, T0), "2026-11-06");
    expect(view.canConfigure).toBe(false);
    expect(view.statutory.find((s) => s.kind === "sss")?.versions.find((v) => v.inForce)?.effectiveFrom).toBe(
      "2025-01-01",
    );
    expect(view.settings.map((s) => s.key)).toEqual([
      "late_grace_min",
      "ot_block_min",
      "pay_unworked_special_days",
      "pay_unworked_regular_holidays",
      "sil_days_per_year",
      "contribution_split",
      "retro_lookback_periods",
    ]);
    const plain = await makeUser();
    await expect(listPayTables(ctx(plain, T0), "2026-11-06")).rejects.toMatchObject({ code: "FORBIDDEN" });
  });

  it("payroll settings need the payroll configuration permission", async () => {
    const staff = await officer();
    await expect(updatePayrollSetting(ctx(staff, T0), "late_grace_min", 5, "Policy")).rejects.toMatchObject({
      code: "FORBIDDEN",
    });
    const configurer = await grant(await makeUser({ name: "Configurer" }), ["payroll.configure"], null);
    await expect(updatePayrollSetting(ctx(configurer, T0), "qr_window_s", 20, "Not payroll")).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    await updatePayrollSetting(ctx(configurer, T0), "late_grace_min", 0, "Confirmed policy: no grace");
  });
});

describe("service incentive leave from the hire date", () => {
  it("credits 5 days once the employee has a year of service, unless set by hand", async () => {
    const workplace = await makeWorkplace();
    const manager = await makeManager([workplace.id]);
    const staff = await officer();
    const senior = await makeUser({ name: "Senior", homeWorkplaceId: workplace.id });
    const junior = await makeUser({ name: "Junior", homeWorkplaceId: workplace.id });
    await savePayProfile(ctx(staff, T0), senior.id, profile({ dateHired: "2020-05-01" }));
    await savePayProfile(ctx(staff, T0), junior.id, profile({ dateHired: "2026-06-01" }));
    const people = (await leaveOverview(ctx(manager, T0), 2026)).people;
    const sil = (id: string) => people.find((p) => p.id === id)!.balances.find((b) => b.type === "sil")!;
    expect(sil(senior.id)).toMatchObject({ credit: 5, remaining: 5 });
    expect(sil(junior.id)).toMatchObject({ credit: 0 });
  });
});

describe("request handling", () => {
  it("the go-live totals route hands the body to the service unconverted, so pesos are converted once", async () => {
    const { readFileSync } = await import("node:fs");
    const routeSource = readFileSync("src/app/api/payroll/opening-balances/route.ts", "utf8");
    expect(routeSource).not.toMatch(/parseJson\(req, openingSchema\)/);
    const { openingSchema } = await import("@/server/services/opening-balances");
    const once = openingSchema.parse({
      userId: "u",
      year: 2026,
      throughDate: "2026-01-31",
      amounts: { grossCentavos: "150,000" },
      reason: "Check",
    });
    expect(once.amounts.grossCentavos).toBe(15_000_000);
    expect(openingSchema.parse(once).amounts.grossCentavos).not.toBe(15_000_000);
  });
});

describe("key rotation", () => {
  it("re-encrypts numbers sealed with an older key the next time the record is saved", async () => {
    const { parseDataKeys, seal, sealedKeyId } = await import("@/server/payroll/vault");
    const staff = await officer();
    const employee = await makeUser();
    const saved = await savePayProfile(ctx(staff, T0), employee.id, profile());
    const olderKey = parseDataKeys("p1:MDEyMzQ1Njc4OWFiY2RlZjAxMjM0NTY3ODlhYmNkZWY=");
    await db
      .update(employeePayProfiles)
      .set({ sssEnc: seal(olderKey, "3412345678", `sss:${employee.id}`) })
      .where(eq(employeePayProfiles.userId, employee.id));

    await savePayProfile(
      ctx(staff, T0),
      employee.id,
      profile({ employeeCode: saved.employeeCode, reason: "Designation" }),
    );
    const [row] = await db.select().from(employeePayProfiles).where(eq(employeePayProfiles.userId, employee.id));
    expect(sealedKeyId(row.sssEnc!)).toBe("p2");
    expect(await revealProtected(ctx(staff, T0), employee.id, "sss")).toMatchObject({ value: "34-1234567-8" });
  });
});
