import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { departments, employeePayProfiles, payRates, user } from "../db/schema";
import { audit } from "../audit";
import { can } from "../access";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { parseCsv, parseLooseDate } from "../payroll/csv";
import { isLocalDate } from "../timesheets/dates";
import { parsePesos, parseProtected, PROTECTED_LABELS, type GovIdField } from "@/lib/gov-ids";
import { loadProfile, profileSchema, writeProfile } from "./pay-records";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";
import { peopleOnly } from "../people";

/** Header names accepted for each column, compared without case, spaces or punctuation. */
const COLUMNS = {
  code: ["employeecode", "code", "employeeno", "employeenumber", "empcode"],
  firstName: ["firstname", "first"],
  middleName: ["middlename", "middle"],
  lastName: ["lastname", "last", "surname"],
  suffix: ["suffix"],
  department: ["department", "dept"],
  designation: ["designation", "position", "jobtitle"],
  dailyRate: ["dailyrate", "rate"],
  dateHired: ["datehired", "hired", "hiredate"],
  birthDate: ["birthday", "birthdate", "dateofbirth"],
  sss: ["sss", "sssno", "sssnumber"],
  philhealth: ["philhealth", "philhealthno", "philhealthnumber", "phic"],
  pagibig: ["hdmf", "pagibig", "pagibigno", "hdmfno"],
  tin: ["tin", "tinno"],
  email: ["email", "emailaddress"],
} as const;
type Column = keyof typeof COLUMNS;

const normal = (h: string) => h.toLowerCase().replace(/[^a-z0-9]/g, "");

export const importSchema = z.object({ csv: z.string().min(1, "Choose a CSV file.").max(2_000_000) });
export const applyImportSchema = importSchema.extend({
  effectiveFrom: z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD)."),
  reason: z.string().trim().min(3, "A reason is required.").max(500),
});

export type ImportRow = {
  line: number;
  code: string;
  name: string;
  status: "ready" | "unmatched" | "invalid" | "self";
  match: { userId: string; name: string; by: "code" | "email" } | null;
  existingProfile: boolean;
  problems: string[];
  needsFixing: { field: string; value: string; message: string }[];
  dailyRateCentavos: number | null;
  values: Record<Column, string>;
};

async function requirePayrollStaff(conn: DbOrTx, ctx: ServiceCtx) {
  enforce(permitted(can(await accessOf(conn, ctx), "payroll.employees"), "Only payroll staff can import pay records."));
}

/** Reads the file and works out, row by row, what an import would do. Nothing is written. */
export async function analyseImport(conn: DbOrTx, ctx: ServiceCtx, csv: string) {
  const table = parseCsv(csv);
  if (table.length < 2) fail("VALIDATION", "The file needs a header row and at least one employee.");
  const header = table[0].map(normal);
  const index = Object.fromEntries(
    (Object.keys(COLUMNS) as Column[]).map((c) => [
      c,
      header.findIndex((h) => (COLUMNS[c] as readonly string[]).includes(h)),
    ]),
  ) as Record<Column, number>;
  const missing = (["code", "firstName", "lastName", "dateHired"] as const).filter((c) => index[c] < 0);
  if (missing.length) {
    fail(
      "VALIDATION",
      `The file has no ${missing.map((m) => ({ code: "EmployeeCode", firstName: "FirstName", lastName: "LastName", dateHired: "DateHired" })[m]).join(", ")} column.`,
    );
  }

  const users = await conn
    .select({ id: user.id, name: user.name, username: user.username, email: user.email })
    .from(user)
    .where(peopleOnly());
  const profiles = await conn
    .select({ userId: employeePayProfiles.userId, code: employeePayProfiles.employeeCode })
    .from(employeePayProfiles);
  const seenCodes = new Map<string, number>();
  const seenUsers = new Map<string, number>();
  const rows: ImportRow[] = [];

  table.slice(1).forEach((cells, i) => {
    const line = i + 2;
    const values = Object.fromEntries(
      (Object.keys(COLUMNS) as Column[]).map((c) => [c, index[c] >= 0 ? (cells[index[c]] ?? "").trim() : ""]),
    ) as Record<Column, string>;
    const problems: string[] = [];
    const needsFixing: ImportRow["needsFixing"] = [];
    const code = values.code;
    const lc = code.toLowerCase();

    let match: ImportRow["match"] = null;
    const byProfile = profiles.find((p) => p.code.toLowerCase() === lc);
    const byUsername = users.find((u) => u.username?.toLowerCase() === lc);
    const byCode = byProfile ? users.find((u) => u.id === byProfile.userId) : byUsername;
    if (code && byCode) match = { userId: byCode.id, name: byCode.name, by: "code" };
    else if (values.email) {
      const byEmail = users.find((u) => u.email.toLowerCase() === values.email.toLowerCase());
      if (byEmail) match = { userId: byEmail.id, name: byEmail.name, by: "email" };
    }

    if (!code) problems.push("No employee code.");
    else if (seenCodes.has(lc)) problems.push(`The same code is on line ${seenCodes.get(lc)}.`);
    else seenCodes.set(lc, line);
    if (!values.firstName || !values.lastName) problems.push("First and last name are required.");
    if (!parseLooseDate(values.dateHired)) problems.push("Date hired is missing or not a date.");
    if (values.birthDate && !parseLooseDate(values.birthDate)) problems.push("Birthday is not a date.");
    const dailyRateCentavos = values.dailyRate ? parsePesos(values.dailyRate) : null;
    if (values.dailyRate && !dailyRateCentavos) problems.push("Daily rate is not an amount.");
    if (match) {
      const otherProfile = profiles.find((p) => p.code.toLowerCase() === lc && p.userId !== match!.userId);
      if (otherProfile) problems.push("This code belongs to another employee's pay record.");
      if (seenUsers.has(match.userId)) problems.push(`The same employee is on line ${seenUsers.get(match.userId)}.`);
      else seenUsers.set(match.userId, line);
    }
    for (const field of ["sss", "philhealth", "pagibig", "tin"] as GovIdField[]) {
      if (!values[field]) continue;
      const parsed = parseProtected(field, values[field]);
      if (!parsed.ok)
        needsFixing.push({ field: PROTECTED_LABELS[field], value: values[field], message: parsed.message });
    }

    const status: ImportRow["status"] = problems.length
      ? "invalid"
      : !match
        ? "unmatched"
        : match.userId === ctx.actor.id
          ? "self"
          : "ready";
    rows.push({
      line,
      code,
      name: [values.lastName, values.firstName].filter(Boolean).join(", "),
      status,
      match,
      existingProfile: !!match && profiles.some((p) => p.userId === match!.userId),
      problems,
      needsFixing,
      dailyRateCentavos,
      values,
    });
  });
  return {
    rows,
    summary: {
      total: rows.length,
      ready: rows.filter((r) => r.status === "ready").length,
      unmatched: rows.filter((r) => r.status === "unmatched").length,
      invalid: rows.filter((r) => r.status === "invalid").length,
      self: rows.filter((r) => r.status === "self").length,
      needsFixing: rows.filter((r) => r.needsFixing.length).length,
    },
  };
}

export async function previewImport(ctx: ServiceCtx, input: z.input<typeof importSchema>) {
  const { csv } = importSchema.parse(input);
  await requirePayrollStaff(db, ctx);
  const result = await analyseImport(db, ctx, csv);
  return { ...result, rows: result.rows.map((r) => ({ ...r, values: undefined })) };
}

/**
 * Applies the ready rows in one transaction. The file is analysed again on the server; the preview is never trusted.
 * Numbers that need fixing are left out, and existing numbers are kept when the file leaves them blank.
 */
export async function applyImport(ctx: ServiceCtx, input: z.input<typeof applyImportSchema>) {
  const data = applyImportSchema.parse(input);
  return db.transaction(async (tx) => {
    await requirePayrollStaff(tx, ctx);
    const { rows, summary } = await analyseImport(tx, ctx, data.csv);
    let profilesWritten = 0;
    let ratesAdded = 0;
    const skippedRates: { line: number; message: string }[] = [];
    for (const r of rows.filter((x) => x.status === "ready")) {
      const v = r.values;
      let departmentId: string | null = null;
      if (v.department) {
        const [dept] = await tx
          .select()
          .from(departments)
          .where(sql`lower(${departments.name}) = lower(${v.department})`);
        departmentId = dept?.id ?? (await tx.insert(departments).values({ name: v.department }).returning())[0].id;
      }
      const existing = await loadProfile(tx, r.match!.userId);
      const fixing = new Set(r.needsFixing.map((n) => n.field));
      const gov = (field: GovIdField) => (v[field] && !fixing.has(PROTECTED_LABELS[field]) ? v[field] : undefined);
      const profile = profileSchema.parse({
        employeeCode: r.code,
        firstName: v.firstName,
        middleName: v.middleName,
        lastName: v.lastName,
        suffix: v.suffix,
        departmentId: departmentId ?? existing?.departmentId ?? null,
        designation: v.designation || existing?.designation,
        dateHired: parseLooseDate(v.dateHired),
        dateSeparated: existing?.dateSeparated ?? null,
        birthDate: parseLooseDate(v.birthDate) ?? existing?.birthDate ?? null,
        taxStatus: existing?.taxStatus ?? "regular",
        paymentMethod: existing?.paymentMethod ?? "cash",
        bankName: existing?.bankName,
        sss: gov("sss"),
        philhealth: gov("philhealth"),
        pagibig: gov("pagibig"),
        tin: gov("tin"),
        reason: data.reason,
      });
      await writeProfile(tx, ctx, r.match!.userId, profile, "pay_profile.import");
      profilesWritten++;
      if (r.dailyRateCentavos) {
        const [same] = await tx
          .select()
          .from(payRates)
          .where(and(eq(payRates.userId, r.match!.userId), eq(payRates.effectiveFrom, data.effectiveFrom)));
        if (same) {
          if (same.dailyRateCentavos !== r.dailyRateCentavos) {
            skippedRates.push({ line: r.line, message: "A different rate already starts on the go-live date." });
          }
        } else {
          const [rate] = await tx
            .insert(payRates)
            .values({
              userId: r.match!.userId,
              dailyRateCentavos: r.dailyRateCentavos,
              effectiveFrom: data.effectiveFrom,
              reason: data.reason,
              createdBy: ctx.actor.id,
            })
            .returning();
          await audit(tx, auditActor(ctx), {
            action: "pay_rate.import",
            entityType: "pay_rate",
            entityId: rate.id,
            after: rate,
            reason: data.reason,
            ...auditMeta(ctx),
          });
          ratesAdded++;
        }
      }
    }
    const result = { ...summary, profilesWritten, ratesAdded, skippedRates };
    await audit(tx, auditActor(ctx), {
      action: "pay_import.apply",
      entityType: "pay_import",
      entityId: data.effectiveFrom,
      after: result,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return result;
  });
}
