import { and, asc, desc, eq, lte } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { payRuleSets, statutoryTables, user } from "../db/schema";
import { audit } from "../audit";
import { can, canAnywhere } from "../access";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { getSettings, PAYROLL_SETTING_KEYS, SETTING_DEFINITIONS, updateSetting } from "../settings";
import { isLocalDate, type LocalDate } from "../timesheets/dates";
import {
  ruleSetSchema,
  STATUTORY_LABELS,
  STATUTORY_SCHEMAS,
  type PagibigTable,
  type PhilhealthTable,
  type RuleSet,
  type SssTable,
  type StatutoryKind,
  type WithholdingTable,
} from "../payroll/statutory";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

const creator = alias(user, "creator");
const STATUTORY_KINDS = Object.keys(STATUTORY_SCHEMAS) as StatutoryKind[];

export const newVersionSchema = z.object({
  kind: z.enum(["rules", ...STATUTORY_KINDS] as ["rules", ...StatutoryKind[]]),
  effectiveFrom: z.string().refine(isLocalDate, "Use a valid date (YYYY-MM-DD)."),
  sourceNote: z.string().trim().min(3, "Say where these values come from, for example the circular number.").max(300),
  data: z.unknown(),
});

async function requireViewer(ctx: ServiceCtx) {
  const access = await accessOf(db, ctx);
  enforce(
    permitted(
      canAnywhere(access, "payroll.configure") ||
        canAnywhere(access, "payroll.prepare") ||
        canAnywhere(access, "payroll.approve"),
      "Only payroll staff can see pay rules and tables.",
    ),
  );
  return access;
}

/** Every version of the rules and tables, newest first, with which one is in force on the given date. */
export async function listPayTables(ctx: ServiceCtx, today: LocalDate) {
  const access = await requireViewer(ctx);
  const rules = await db
    .select({ r: payRuleSets, createdByName: creator.name })
    .from(payRuleSets)
    .leftJoin(creator, eq(creator.id, payRuleSets.createdBy))
    .orderBy(desc(payRuleSets.effectiveFrom));
  const tables = await db
    .select({ t: statutoryTables, createdByName: creator.name })
    .from(statutoryTables)
    .leftJoin(creator, eq(creator.id, statutoryTables.createdBy))
    .orderBy(asc(statutoryTables.kind), desc(statutoryTables.effectiveFrom));
  const inForce = (dates: string[]) => dates.find((d) => d <= today) ?? null;
  const settings = await getSettings(db);
  return {
    canConfigure: can(access, "payroll.configure"),
    rules: rules.map(({ r, createdByName }) => ({
      id: r.id,
      effectiveFrom: r.effectiveFrom,
      sourceNote: r.sourceNote,
      createdByName: createdByName ?? "Seeded",
      data: r.rules as RuleSet,
      inForce: inForce(rules.map((x) => x.r.effectiveFrom)) === r.effectiveFrom,
    })),
    statutory: STATUTORY_KINDS.map((kind) => {
      const mine = tables.filter((x) => x.t.kind === kind);
      const current = inForce(mine.map((x) => x.t.effectiveFrom));
      return {
        kind,
        label: STATUTORY_LABELS[kind],
        versions: mine.map(({ t, createdByName }) => ({
          id: t.id,
          effectiveFrom: t.effectiveFrom,
          sourceNote: t.sourceNote,
          createdByName: createdByName ?? "Seeded",
          data: t.table,
          inForce: t.effectiveFrom === current,
        })),
      };
    }),
    settings: PAYROLL_SETTING_KEYS.map((key) => ({
      key,
      label: SETTING_DEFINITIONS[key].label,
      value: settings[key] as number,
      defaultValue: SETTING_DEFINITIONS[key].default as number,
    })),
  };
}

/** Adds a new version. Versions are never edited: a correction is another version from a date. */
export async function addPayTableVersion(ctx: ServiceCtx, input: z.input<typeof newVersionSchema>) {
  const data = newVersionSchema.parse(input);
  return db.transaction(async (tx) => {
    enforce(
      permitted(can(await accessOf(tx, ctx), "payroll.configure"), "Only people who configure payroll can do this."),
    );
    if (data.kind === "rules") {
      const rules = ruleSetSchema.parse(data.data);
      const [clash] = await tx
        .select({ id: payRuleSets.id })
        .from(payRuleSets)
        .where(eq(payRuleSets.effectiveFrom, data.effectiveFrom));
      if (clash) fail("INVALID_STATE", "A version already starts on that date. Choose another date.");
      const [row] = await tx
        .insert(payRuleSets)
        .values({ effectiveFrom: data.effectiveFrom, rules, sourceNote: data.sourceNote, createdBy: ctx.actor.id })
        .returning();
      await audit(tx, auditActor(ctx), {
        action: "pay_rules.add_version",
        entityType: "pay_rule_set",
        entityId: row.id,
        after: row,
        reason: data.sourceNote,
        ...auditMeta(ctx),
      });
      return row;
    }
    const table = STATUTORY_SCHEMAS[data.kind].parse(data.data);
    const [clash] = await tx
      .select({ id: statutoryTables.id })
      .from(statutoryTables)
      .where(and(eq(statutoryTables.kind, data.kind), eq(statutoryTables.effectiveFrom, data.effectiveFrom)));
    if (clash) fail("INVALID_STATE", "A version already starts on that date. Choose another date.");
    const [row] = await tx
      .insert(statutoryTables)
      .values({
        kind: data.kind,
        effectiveFrom: data.effectiveFrom,
        table,
        sourceNote: data.sourceNote,
        createdBy: ctx.actor.id,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "statutory_table.add_version",
      entityType: "statutory_table",
      entityId: row.id,
      after: row,
      reason: data.sourceNote,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function updatePayrollSetting(ctx: ServiceCtx, key: string, value: unknown, reason: string) {
  if (!(PAYROLL_SETTING_KEYS as readonly string[]).includes(key)) fail("NOT_FOUND", "Not a payroll setting.");
  await db.transaction(async (tx) => {
    enforce(
      permitted(can(await accessOf(tx, ctx), "payroll.configure"), "Only people who configure payroll can do this."),
    );
    await updateSetting(tx, auditActor(ctx), key, value, reason);
  });
}

export type VersionsInForce = {
  rules: { id: string; data: RuleSet } | null;
  sss: { id: string; data: SssTable } | null;
  philhealth: { id: string; data: PhilhealthTable } | null;
  pagibig: { id: string; data: PagibigTable } | null;
  withholding_semi_monthly: { id: string; data: WithholdingTable } | null;
  withholding_annual: { id: string; data: WithholdingTable } | null;
  missing: string[];
};

/** The rule set and each statutory table in force on a date (a period's end date), and which are missing. */
export async function versionsInForce(conn: DbOrTx, date: LocalDate): Promise<VersionsInForce> {
  const [rules] = await conn
    .select()
    .from(payRuleSets)
    .where(lte(payRuleSets.effectiveFrom, date))
    .orderBy(desc(payRuleSets.effectiveFrom))
    .limit(1);
  const out: VersionsInForce = {
    rules: rules ? { id: rules.id, data: ruleSetSchema.parse(rules.rules) } : null,
    sss: null,
    philhealth: null,
    pagibig: null,
    withholding_semi_monthly: null,
    withholding_annual: null,
    missing: [],
  };
  if (!rules) out.missing.push("Premium pay rules");
  for (const kind of STATUTORY_KINDS) {
    const [row] = await conn
      .select()
      .from(statutoryTables)
      .where(and(eq(statutoryTables.kind, kind), lte(statutoryTables.effectiveFrom, date)))
      .orderBy(desc(statutoryTables.effectiveFrom))
      .limit(1);
    if (row) (out as Record<string, unknown>)[kind] = { id: row.id, data: STATUTORY_SCHEMAS[kind].parse(row.table) };
    else out.missing.push(STATUTORY_LABELS[kind]);
  }
  return out;
}
