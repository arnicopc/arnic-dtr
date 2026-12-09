import { eq } from "drizzle-orm";
import { z } from "zod";
import type { DbOrTx } from "./db";
import { settings } from "./db/schema";
import { audit, type AuditActor } from "./audit";
import { fail } from "./errors";

export const SETTING_DEFINITIONS = {
  qr_window_s: {
    default: 30,
    schema: z.number().int().min(10).max(120),
    label: "QR rotation (seconds)",
  },
  qr_overlap_s: {
    default: 10,
    schema: z.number().int().min(0).max(30),
    label: "QR overlap (seconds)",
  },
  nonce_ttl_s: {
    default: 90,
    schema: z.number().int().min(30).max(300),
    label: "Confirmation time limit (seconds)",
  },
  duty_grace_min: {
    default: 15,
    schema: z.number().int().min(0).max(120),
    label: "Duty grace period (minutes)",
  },
  temp_default_min: {
    default: 30,
    schema: z.number().int().min(5).max(240),
    label: "Default temporary authority (minutes)",
  },
  temp_max_min: {
    default: 240,
    schema: z.number().int().min(5).max(720),
    label: "Maximum temporary authority (minutes)",
  },
  manager_session_max_h: {
    default: 12,
    schema: z.number().int().min(1).max(24),
    label: "Maximum manager session (hours)",
  },
  store_device_session_max_h: {
    default: 16,
    schema: z.number().int().min(1).max(24),
    label: "Store device session length (hours)",
  },
  cooldown_s: {
    default: 120,
    schema: z.number().int().min(0).max(900),
    label: "Duplicate cooldown (seconds)",
  },
  max_open_shift_h: {
    default: 16,
    schema: z.number().int().min(4).max(48),
    label: "Maximum open shift (hours)",
  },
  evidence_retention_days: {
    default: 90,
    schema: z.number().int().min(7).max(3650),
    label: "Evidence retention (days)",
  },
  roster_poll_s: {
    default: 5,
    schema: z.number().int().min(2).max(60),
    label: "Roster refresh (seconds)",
  },
  scan_rate_per_min: {
    default: 10,
    schema: z.number().int().min(1).max(120),
    label: "Scans per user per minute",
  },
  scan_rate_per_ip_min: {
    default: 60,
    schema: z.number().int().min(1).max(1000),
    label: "Scans per IP per minute",
  },
  signin_max_failures: {
    default: 5,
    schema: z.number().int().min(3).max(20),
    label: "Failed sign-ins before lock",
  },
  signin_lock_min: {
    default: 15,
    schema: z.number().int().min(1).max(240),
    label: "Sign-in lock period (minutes)",
  },
  late_grace_min: {
    default: 0,
    schema: z.number().int().min(0).max(60),
    label: "Late grace period (minutes)",
  },
  ot_block_min: {
    default: 1,
    schema: z.number().int().min(1).max(60),
    label: "Overtime counted in blocks of (minutes)",
  },
  pay_unworked_special_days: {
    default: 0,
    schema: z.number().int().min(0).max(1),
    label: "Pay unworked special non-working days (1 = yes, 0 = no)",
  },
  pay_unworked_regular_holidays: {
    default: 1,
    schema: z.number().int().min(0).max(1),
    label: "Pay unworked regular holidays (1 = yes, as the Labor Code requires; 0 = only those who work)",
  },
  sil_days_per_year: {
    default: 5,
    schema: z.number().int().min(5).max(30),
    label: "Service incentive leave (days a year)",
  },
  contribution_split: {
    default: 1,
    schema: z.number().int().min(0).max(1),
    label: "Deduct contributions half in each payroll (1 = yes, 0 = all in the second payroll)",
  },
  retro_lookback_periods: {
    default: 6,
    schema: z.number().int().min(0).max(24),
    label: "Pay periods checked for late changes (retroactive adjustments)",
  },
  record_retention_years: {
    default: null as number | null,
    schema: z.number().int().min(1).max(100).nullable(),
    label: "Official record retention (years, empty = keep)",
  },
} as const;

export type SettingKey = keyof typeof SETTING_DEFINITIONS;

/** Settings that change pay. They are managed under Payroll settings, with the payroll.configure permission. */
export const PAYROLL_SETTING_KEYS = [
  "late_grace_min",
  "ot_block_min",
  "pay_unworked_special_days",
  "pay_unworked_regular_holidays",
  "sil_days_per_year",
  "contribution_split",
  "retro_lookback_periods",
] as const satisfies readonly SettingKey[];

export const isPayrollSetting = (key: string) => (PAYROLL_SETTING_KEYS as readonly string[]).includes(key);
export type Settings = {
  [K in SettingKey]: z.infer<(typeof SETTING_DEFINITIONS)[K]["schema"]>;
};

export function defaultSettings(): Settings {
  const out = {} as Record<string, unknown>;
  for (const [key, def] of Object.entries(SETTING_DEFINITIONS)) out[key] = def.default;
  return out as Settings;
}

export async function getSettings(db: DbOrTx): Promise<Settings> {
  const rows = await db.select({ key: settings.key, value: settings.value }).from(settings);
  const out = defaultSettings() as Record<string, unknown>;
  for (const row of rows) {
    const def = SETTING_DEFINITIONS[row.key as SettingKey];
    if (!def) continue;
    const parsed = def.schema.safeParse(row.value);
    if (parsed.success) out[row.key] = parsed.data;
  }
  return out as Settings;
}

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTING_DEFINITIONS, key);
}

export async function updateSetting(
  db: DbOrTx,
  actor: AuditActor,
  key: string,
  value: unknown,
  reason: string,
): Promise<void> {
  if (!isSettingKey(key)) fail("NOT_FOUND", `Unknown setting ${key}.`);
  if (!reason.trim()) fail("VALIDATION", "A reason is required.");
  const parsed = SETTING_DEFINITIONS[key].schema.parse(value);
  const before = (await getSettings(db))[key];
  await db
    .insert(settings)
    .values({ key, value: parsed, updatedBy: actor.id })
    .onConflictDoUpdate({
      target: settings.key,
      set: { value: parsed, updatedBy: actor.id, updatedAt: new Date() },
    });
  await audit(db, actor, {
    action: "setting.update",
    entityType: "setting",
    entityId: key,
    before: { value: before },
    after: { value: parsed },
    reason,
  });
}

export async function getSettingRow(db: DbOrTx, key: SettingKey) {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return row;
}
