import { and, asc, desc, eq, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import {
  departments,
  employeePayProfiles,
  payRates,
  payrollOpeningBalances,
  scheduleAssignments,
  user,
  workplaces,
  type PayProfile,
} from "../db/schema";
import { audit } from "../audit";
import { can } from "../access";
import { dbNow } from "../clock";
import { env } from "../env";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { open, seal, sealedKeyId } from "../payroll/vault";
import { rateOn } from "../payroll/rates";
import { isLocalDate, localDateFor } from "../timesheets/dates";
import {
  formatProtected,
  maskProtected,
  parsePesos,
  parseProtected,
  PROTECTED_FIELDS,
  PROTECTED_LABELS,
  type ProtectedField,
} from "@/lib/gov-ids";
import { DEFAULT_TZ } from "@/lib/time";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";
import { peopleOnly } from "../people";

const creator = alias(user, "creator");
const reason = z.string().trim().min(3, "A reason is required.").max(500);
const localDate = z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD).");
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .nullish()
    .transform((v) => v || null);
/** Undefined keeps the stored value; an empty string clears it. */
const protectedInput = z.string().trim().max(40).optional();

export const COLUMN: Record<ProtectedField, "sssEnc" | "philhealthEnc" | "pagibigEnc" | "tinEnc" | "bankAccountEnc"> = {
  sss: "sssEnc",
  philhealth: "philhealthEnc",
  pagibig: "pagibigEnc",
  tin: "tinEnc",
  bank_account: "bankAccountEnc",
};

export const profileSchema = z
  .object({
    employeeCode: z.string().trim().min(1, "Enter the employee code.").max(32),
    firstName: z.string().trim().min(1, "Enter the first name.").max(80),
    middleName: optionalText(80),
    lastName: z.string().trim().min(1, "Enter the last name.").max(80),
    suffix: optionalText(10),
    departmentId: z
      .uuid()
      .nullish()
      .transform((v) => v ?? null),
    designation: optionalText(80),
    dateHired: localDate,
    dateSeparated: localDate.nullish().transform((v) => v ?? null),
    birthDate: localDate.nullish().transform((v) => v ?? null),
    taxStatus: z.enum(["regular", "minimum_wage"]),
    paymentMethod: z.enum(["cash", "bank"]),
    bankName: optionalText(80),
    sss: protectedInput,
    philhealth: protectedInput,
    pagibig: protectedInput,
    tin: protectedInput,
    bank_account: protectedInput,
    reason,
  })
  .refine((p) => !p.dateSeparated || p.dateSeparated >= p.dateHired, {
    message: "The separation date can't be before the hire date.",
    path: ["dateSeparated"],
  });

export const rateSchema = z.object({
  dailyRate: z.union([z.string(), z.number()]),
  effectiveFrom: localDate,
  reason,
});

export const departmentSchema = z.object({ name: z.string().trim().min(2, "Name the department.").max(80) });

export function dataKeys() {
  const keys = env().PAYROLL_DATA_KEYS;
  if (!keys) fail("INVALID_STATE", "Government and bank numbers can't be saved until PAYROLL_DATA_KEYS is set.");
  return keys;
}

const ctxKey = (field: ProtectedField, userId: string) => `${field}:${userId}`;

export function readProtected(profile: PayProfile, field: ProtectedField): string | null {
  const sealed = profile[COLUMN[field]];
  return sealed ? open(dataKeys(), sealed, ctxKey(field, profile.userId)) : null;
}

/** The profile as shown in lists, sheets and audit entries: government and bank numbers masked. */
export function maskedProfile(p: PayProfile) {
  const masked = Object.fromEntries(
    PROTECTED_FIELDS.map((f) => [f, p[COLUMN[f]] ? maskProtected(readProtected(p, f)) : null]),
  ) as Record<ProtectedField, string | null>;
  return {
    userId: p.userId,
    employeeCode: p.employeeCode,
    firstName: p.firstName,
    middleName: p.middleName,
    lastName: p.lastName,
    suffix: p.suffix,
    departmentId: p.departmentId,
    designation: p.designation,
    dateHired: p.dateHired,
    dateSeparated: p.dateSeparated,
    birthDate: p.birthDate,
    payBasis: p.payBasis,
    taxStatus: p.taxStatus,
    paymentMethod: p.paymentMethod,
    bankName: p.bankName,
    protected: masked,
  };
}

export const fullName = (p: Pick<PayProfile, "firstName" | "middleName" | "lastName" | "suffix">) =>
  `${p.lastName}, ${p.firstName}${p.middleName ? ` ${p.middleName[0]}.` : ""}${p.suffix ? ` ${p.suffix}` : ""}`;

async function requirePayrollStaff(conn: DbOrTx, ctx: ServiceCtx) {
  enforce(permitted(can(await accessOf(conn, ctx), "payroll.employees"), "Only payroll staff can see pay records."));
}

function assertNotSelf(ctx: ServiceCtx, userId: string) {
  if (userId === ctx.actor.id) fail("SELF_APPROVAL", "Someone else must change your own pay record.");
}

export async function loadProfile(conn: DbOrTx, userId: string) {
  const [p] = await conn.select().from(employeePayProfiles).where(eq(employeePayProfiles.userId, userId));
  return p ?? null;
}

/** Writes a profile inside a transaction. Shared by the profile form and the import. */
export async function writeProfile(
  tx: DbOrTx,
  ctx: ServiceCtx,
  userId: string,
  data: z.output<typeof profileSchema>,
  action: string,
) {
  const before = await loadProfile(tx, userId);
  const [codeClash] = await tx
    .select({ userId: employeePayProfiles.userId })
    .from(employeePayProfiles)
    .where(
      and(
        sql`lower(${employeePayProfiles.employeeCode}) = lower(${data.employeeCode})`,
        ne(employeePayProfiles.userId, userId),
      ),
    );
  if (codeClash) {
    fail("VALIDATION", "Another employee already has this code.", [
      { path: "employeeCode", message: "Another employee already has this code." },
    ]);
  }
  const sealed: Partial<Record<(typeof COLUMN)[ProtectedField], Buffer | null>> = {};
  const issues: { path: string; message: string }[] = [];
  for (const field of PROTECTED_FIELDS) {
    const raw = data[field];
    if (raw === undefined) continue;
    if (raw === "") {
      sealed[COLUMN[field]] = null;
      continue;
    }
    const parsed = parseProtected(field, raw);
    if (!parsed.ok) issues.push({ path: field, message: parsed.message });
    else sealed[COLUMN[field]] = seal(dataKeys(), parsed.digits, ctxKey(field, userId));
  }
  if (issues.length) fail("VALIDATION", "Some numbers are not in the right format.", issues);
  // Numbers left unchanged but sealed with an older key are re-sealed with the current one, completing a rotation.
  if (before) {
    for (const field of PROTECTED_FIELDS) {
      const old = before[COLUMN[field]];
      if (sealed[COLUMN[field]] !== undefined || !old || sealedKeyId(old) === dataKeys().active) continue;
      sealed[COLUMN[field]] = seal(dataKeys(), open(dataKeys(), old, ctxKey(field, userId)), ctxKey(field, userId));
    }
  }
  const willHaveAccount = sealed.bankAccountEnc !== undefined ? !!sealed.bankAccountEnc : !!before?.bankAccountEnc;
  if (data.paymentMethod === "bank" && (!data.bankName || !willHaveAccount)) {
    fail("VALIDATION", "Bank payment needs the bank name and account number.", [
      { path: data.bankName ? "bank_account" : "bankName", message: "Needed for bank payment." },
    ]);
  }
  const now = ctx.now ?? (await dbNow(tx));
  const values = {
    employeeCode: data.employeeCode,
    firstName: data.firstName,
    middleName: data.middleName,
    lastName: data.lastName,
    suffix: data.suffix,
    departmentId: data.departmentId,
    designation: data.designation,
    dateHired: data.dateHired,
    dateSeparated: data.dateSeparated,
    birthDate: data.birthDate,
    taxStatus: data.taxStatus,
    paymentMethod: data.paymentMethod,
    bankName: data.bankName,
    ...sealed,
    updatedBy: ctx.actor.id,
    updatedAt: now,
  };
  const [row] = await tx
    .insert(employeePayProfiles)
    .values({ userId, ...values })
    .onConflictDoUpdate({ target: employeePayProfiles.userId, set: values })
    .returning();
  await audit(tx, auditActor(ctx), {
    action,
    entityType: "pay_profile",
    entityId: userId,
    before: before ? maskedProfile(before) : null,
    after: maskedProfile(row),
    reason: data.reason,
    ...auditMeta(ctx),
  });
  return row;
}

export async function savePayProfile(ctx: ServiceCtx, userId: string, input: z.input<typeof profileSchema>) {
  const data = profileSchema.parse(input);
  return db.transaction(async (tx) => {
    await requirePayrollStaff(tx, ctx);
    assertNotSelf(ctx, userId);
    const [target] = await tx.select({ id: user.id }).from(user).where(eq(user.id, userId)).for("update");
    if (!target) fail("NOT_FOUND", "Employee not found.");
    const existed = !!(await loadProfile(tx, userId));
    return maskedProfile(
      await writeProfile(tx, ctx, userId, data, existed ? "pay_profile.update" : "pay_profile.create"),
    );
  });
}

/** The full number, for payroll staff or the employee themselves. Every reveal is audited. */
export async function revealProtected(ctx: ServiceCtx, userId: string, field: ProtectedField) {
  if (!PROTECTED_FIELDS.includes(field)) fail("VALIDATION", "Unknown field.");
  if (userId !== ctx.actor.id) await requirePayrollStaff(db, ctx);
  const profile = await loadProfile(db, userId);
  const digits = profile ? readProtected(profile, field) : null;
  if (!digits) fail("NOT_FOUND", `No ${PROTECTED_LABELS[field].toLowerCase()} on record.`);
  await audit(db, auditActor(ctx), {
    action: "pay_profile.reveal",
    entityType: "pay_profile",
    entityId: userId,
    after: { field },
    ...auditMeta(ctx),
  });
  return { field, value: formatProtected(field, digits) };
}

export async function addPayRate(ctx: ServiceCtx, userId: string, input: z.input<typeof rateSchema>) {
  const data = rateSchema.parse(input);
  const cents = parsePesos(data.dailyRate);
  if (!cents)
    fail("VALIDATION", "Enter the daily rate in pesos.", [
      { path: "dailyRate", message: "Enter an amount like 695.00." },
    ]);
  return db.transaction(async (tx) => {
    await requirePayrollStaff(tx, ctx);
    assertNotSelf(ctx, userId);
    const profile = await loadProfile(tx, userId);
    if (!profile) fail("INVALID_STATE", "Save the pay profile first.");
    const [clash] = await tx
      .select({ id: payRates.id })
      .from(payRates)
      .where(and(eq(payRates.userId, userId), eq(payRates.effectiveFrom, data.effectiveFrom)));
    if (clash) fail("INVALID_STATE", "A rate already starts on that date. Choose another date.");
    const [row] = await tx
      .insert(payRates)
      .values({
        userId,
        dailyRateCentavos: cents,
        effectiveFrom: data.effectiveFrom,
        reason: data.reason,
        createdBy: ctx.actor.id,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "pay_rate.add",
      entityType: "pay_rate",
      entityId: row.id,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function listDepartments() {
  return db.select().from(departments).orderBy(asc(departments.name));
}

export async function createDepartment(ctx: ServiceCtx, input: z.input<typeof departmentSchema>) {
  const data = departmentSchema.parse(input);
  return db.transaction(async (tx) => {
    await requirePayrollStaff(tx, ctx);
    const [clash] = await tx
      .select()
      .from(departments)
      .where(sql`lower(${departments.name}) = lower(${data.name})`);
    if (clash) fail("INVALID_STATE", "This department already exists.");
    const [row] = await tx.insert(departments).values({ name: data.name }).returning();
    await audit(tx, auditActor(ctx), {
      action: "department.create",
      entityType: "department",
      entityId: row.id,
      after: row,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function setDepartmentActive(ctx: ServiceCtx, id: string, active: boolean) {
  return db.transaction(async (tx) => {
    await requirePayrollStaff(tx, ctx);
    const [before] = await tx.select().from(departments).where(eq(departments.id, id));
    if (!before) fail("NOT_FOUND", "Department not found.");
    const [row] = await tx.update(departments).set({ active }).where(eq(departments.id, id)).returning();
    await audit(tx, auditActor(ctx), {
      action: active ? "department.reactivate" : "department.deactivate",
      entityType: "department",
      entityId: id,
      before,
      after: row,
      ...auditMeta(ctx),
    });
    return row;
  });
}

/** Everyone with a DTR account, with their pay record summary and what's missing before payroll. */
export async function listPayRecords(ctx: ServiceCtx) {
  await requirePayrollStaff(db, ctx);
  const today = localDateFor(ctx.now ?? (await dbNow(db)), DEFAULT_TZ);
  const people = await db
    .select({
      id: user.id,
      name: user.name,
      username: user.username,
      active: user.active,
      workplaceName: workplaces.name,
      profile: employeePayProfiles,
      departmentName: departments.name,
    })
    .from(user)
    .leftJoin(workplaces, eq(workplaces.id, user.homeWorkplaceId))
    .leftJoin(employeePayProfiles, eq(employeePayProfiles.userId, user.id))
    .leftJoin(departments, eq(departments.id, employeePayProfiles.departmentId))
    .where(peopleOnly())
    .orderBy(asc(user.name));
  const rates = await db.select().from(payRates);
  const scheduled = new Set(
    (await db.selectDistinct({ userId: scheduleAssignments.userId }).from(scheduleAssignments)).map((r) => r.userId),
  );
  return people
    .filter((p) => p.active || p.profile)
    .map((p) => {
      const mine = rates.filter((r) => r.userId === p.id);
      const current = rateOn(mine, today);
      return {
        id: p.id,
        name: p.name,
        username: p.username,
        active: p.active,
        workplaceName: p.workplaceName,
        isSelf: p.id === ctx.actor.id,
        employeeCode: p.profile?.employeeCode ?? null,
        fullName: p.profile ? fullName(p.profile) : null,
        departmentName: p.departmentName,
        designation: p.profile?.designation ?? null,
        taxStatus: p.profile?.taxStatus ?? null,
        dateHired: p.profile?.dateHired ?? null,
        dailyRateCentavos: current,
        missing: [
          ...(p.profile ? [] : ["Pay profile"]),
          ...(current === null ? ["Daily rate"] : []),
          ...(scheduled.has(p.id) ? [] : ["Work schedule"]),
        ],
      };
    });
}

/** One person's pay record for the detail sheet. */
export async function getPayRecord(ctx: ServiceCtx, userId: string) {
  await requirePayrollStaff(db, ctx);
  const [person] = await db
    .select({ id: user.id, name: user.name, username: user.username, workplaceName: workplaces.name })
    .from(user)
    .leftJoin(workplaces, eq(workplaces.id, user.homeWorkplaceId))
    .where(eq(user.id, userId));
  if (!person) fail("NOT_FOUND", "Employee not found.");
  const profile = await loadProfile(db, userId);
  const rates = await db
    .select({ r: payRates, createdByName: creator.name })
    .from(payRates)
    .innerJoin(creator, eq(creator.id, payRates.createdBy))
    .where(eq(payRates.userId, userId))
    .orderBy(desc(payRates.effectiveFrom));
  const openings = await db
    .select({ o: payrollOpeningBalances, enteredByName: creator.name })
    .from(payrollOpeningBalances)
    .innerJoin(creator, eq(creator.id, payrollOpeningBalances.enteredBy))
    .where(eq(payrollOpeningBalances.userId, userId))
    .orderBy(desc(payrollOpeningBalances.enteredAt));
  return {
    person: { ...person, isSelf: userId === ctx.actor.id },
    profile: profile ? maskedProfile(profile) : null,
    rates: rates.map(({ r, createdByName }) => ({
      id: r.id,
      dailyRateCentavos: r.dailyRateCentavos,
      effectiveFrom: r.effectiveFrom,
      reason: r.reason,
      createdByName,
      createdAt: r.createdAt.toISOString(),
    })),
    openingHistory: openings.map(({ o, enteredByName }) => ({
      ...o,
      enteredAt: o.enteredAt.toISOString(),
      enteredByName,
    })),
  };
}
