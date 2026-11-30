import { and, asc, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { employeePayProfiles, payrollOpeningBalances, user, type OpeningBalance } from "../db/schema";
import { audit } from "../audit";
import { can } from "../access";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { isLocalDate } from "../timesheets/dates";
import { parsePesos } from "@/lib/gov-ids";
import { fullName } from "./pay-records";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

/** The amounts on the "Totals before go-live" form, in the order they are shown. */
export const OPENING_FIELDS = [
  ["grossCentavos", "Gross pay"],
  ["taxableCentavos", "Taxable pay"],
  ["taxWithheldCentavos", "Tax withheld"],
  ["sssEeCentavos", "SSS (employee share)"],
  ["philhealthEeCentavos", "PhilHealth (employee share)"],
  ["pagibigEeCentavos", "Pag-IBIG (employee share)"],
  ["basicFor13thCentavos", "Basic pay counted for the 13th month"],
  ["nontaxableBenefitsCentavos", "Non-taxable 13th-month and other benefits paid"],
  ["goliveMonthSssEeCentavos", "SSS already deducted in the go-live month"],
  ["goliveMonthPhilhealthEeCentavos", "PhilHealth already deducted in the go-live month"],
  ["goliveMonthPagibigEeCentavos", "Pag-IBIG already deducted in the go-live month"],
] as const;
export type OpeningField = (typeof OPENING_FIELDS)[number][0];

const amount = z.union([z.string(), z.number()]).transform((v, c) => {
  const cents = v === "" ? 0 : parsePesos(v);
  if (cents === null) {
    c.addIssue({ code: "custom", message: "Enter an amount in pesos, like 12,345.67." });
    return z.NEVER;
  }
  return cents;
});

export const openingSchema = z
  .object({
    userId: z.string().min(1),
    year: z.number().int().min(2000).max(2100),
    throughDate: z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD)."),
    amounts: z.object(
      Object.fromEntries(OPENING_FIELDS.map(([k]) => [k, amount.default(0)])) as unknown as Record<
        OpeningField,
        z.ZodDefault<typeof amount>
      >,
    ),
    reason: z.string().trim().min(3, "A reason is required.").max(500),
  })
  .refine((v) => Number(v.throughDate.slice(0, 4)) === v.year, {
    message: "The date must be in the same year.",
    path: ["throughDate"],
  })
  .refine((v) => v.amounts.taxableCentavos <= v.amounts.grossCentavos, {
    message: "Taxable pay can't be more than gross pay.",
    path: ["amounts.taxableCentavos"],
  });

/** The entry in force for a person and year: the most recent one. */
export async function currentOpening(conn: DbOrTx, userId: string, year: number): Promise<OpeningBalance | null> {
  const [row] = await conn
    .select()
    .from(payrollOpeningBalances)
    .where(and(eq(payrollOpeningBalances.userId, userId), eq(payrollOpeningBalances.year, year)))
    .orderBy(desc(payrollOpeningBalances.enteredAt), desc(payrollOpeningBalances.id))
    .limit(1);
  return row ?? null;
}

export async function saveOpening(ctx: ServiceCtx, input: z.input<typeof openingSchema>) {
  const data = openingSchema.parse(input);
  return db.transaction(async (tx) => {
    enforce(permitted(can(await accessOf(tx, ctx), "payroll.employees"), "Only payroll staff can enter these totals."));
    if (data.userId === ctx.actor.id) fail("SELF_APPROVAL", "Someone else must enter your own totals.");
    const [target] = await tx.select({ id: user.id }).from(user).where(eq(user.id, data.userId)).for("update");
    if (!target) fail("NOT_FOUND", "Employee not found.");
    const before = await currentOpening(tx, data.userId, data.year);
    const [row] = await tx
      .insert(payrollOpeningBalances)
      .values({
        userId: data.userId,
        year: data.year,
        throughDate: data.throughDate,
        ...data.amounts,
        reason: data.reason,
        enteredBy: ctx.actor.id,
        ...(ctx.now ? { enteredAt: ctx.now } : {}),
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: before ? "opening_balance.replace" : "opening_balance.enter",
      entityType: "payroll_opening_balance",
      entityId: `${data.userId}:${data.year}`,
      before,
      after: row,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

/** Everyone with a pay profile and their totals in force for the year, for the all-employees grid. */
export async function listOpenings(ctx: ServiceCtx, year: number) {
  enforce(permitted(can(await accessOf(db, ctx), "payroll.employees"), "Only payroll staff can see these totals."));
  const people = await db
    .select({ id: user.id, profile: employeePayProfiles })
    .from(employeePayProfiles)
    .innerJoin(user, eq(user.id, employeePayProfiles.userId))
    .orderBy(asc(employeePayProfiles.lastName), asc(employeePayProfiles.firstName));
  const rows = await db
    .select()
    .from(payrollOpeningBalances)
    .where(eq(payrollOpeningBalances.year, year))
    .orderBy(desc(payrollOpeningBalances.enteredAt), desc(payrollOpeningBalances.id));
  return people.map((p) => {
    const mine = rows.filter((r) => r.userId === p.id);
    return {
      userId: p.id,
      employeeCode: p.profile.employeeCode,
      fullName: fullName(p.profile),
      isSelf: p.id === ctx.actor.id,
      current: mine[0] ? { ...mine[0], enteredAt: mine[0].enteredAt.toISOString() } : null,
      versions: mine.length,
    };
  });
}
