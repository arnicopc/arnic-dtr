import "server-only";
import { z } from "zod";
import { parseDataKeys } from "./payroll/vault";

const qrSecrets = z
  .string()
  .min(1)
  .transform((raw, ctx) => {
    const entries = raw.split(",").map((pair) => pair.trim().split(":"));
    const map = new Map<string, string>();
    for (const [id, secret] of entries) {
      if (!id || !secret || secret.length < 32) {
        ctx.addIssue({
          code: "custom",
          message: "QR_SECRETS must be 'keyId:secret' pairs with secrets of at least 32 characters",
        });
        return z.NEVER;
      }
      map.set(id, secret);
    }
    return { active: entries[0][0], keys: map };
  });

const payrollDataKeys = z
  .string()
  .optional()
  .transform((raw, ctx) => {
    if (!raw?.trim()) return null;
    try {
      return parseDataKeys(raw);
    } catch (err) {
      ctx.addIssue({ code: "custom", message: (err as Error).message });
      return z.NEVER;
    }
  });

const schema = z.object({
  DATABASE_URL: z.string().url(),
  APP_URL: z.string().url(),
  BETTER_AUTH_SECRET: z.string().min(32),
  QR_SECRETS: qrSecrets,
  /** Optional until pay records are used; government and bank numbers can't be saved without it. */
  PAYROLL_DATA_KEYS: payrollDataKeys,
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;

export function env(): Env {
  cached ??= schema.parse(process.env);
  return cached;
}
