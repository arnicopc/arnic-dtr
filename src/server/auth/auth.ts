import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware, isAPIError } from "better-auth/api";
import { nextCookies } from "better-auth/next-js";
import { twoFactor, username } from "better-auth/plugins";
import { eq } from "drizzle-orm";
import { db } from "../db";
import { account, session, twoFactor as twoFactorTable, user, verification } from "../db/schema";
import { countRecent, hitRateLimit, clearKey } from "../rate-limit";
import { getSettings } from "../settings";
import { dbNow } from "../clock";

export const USERNAME_PATTERN = /^[A-Za-z0-9._-]{3,32}$/;

const signInFailureKey = (name: string) => `signin-fail:${name.trim().toLowerCase()}`;

function usernameFromBody(body: unknown): string | null {
  const value = (body as { username?: unknown } | undefined)?.username;
  return typeof value === "string" && value.trim() ? value : null;
}

export const auth = betterAuth({
  appName: "Arnic DTR",
  baseURL: process.env.BETTER_AUTH_URL ?? process.env.APP_URL,
  trustedOrigins: process.env.APP_URL ? [process.env.APP_URL] : [],
  database: drizzleAdapter(db, {
    provider: "pg",
    schema: { user, session, account, verification, twoFactor: twoFactorTable },
  }),
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 10,
  },
  session: {
    expiresIn: 60 * 60 * 12,
    updateAge: 60 * 30,
  },
  user: {
    additionalFields: {
      role: { type: "string", input: false, required: false },
      isLeadEligible: { type: "boolean", input: false, required: false },
      tempVerifierEligible: { type: "boolean", input: false, required: false },
      homeWorkplaceId: { type: "string", input: false, required: false },
      active: { type: "boolean", input: false, required: false },
    },
  },
  rateLimit: {
    enabled: true,
    window: 60,
    max: 100,
    customRules: {
      "/sign-in/username": { window: 60, max: 20 },
      "/two-factor/verify-totp": { window: 60, max: 10 },
      "/two-factor/verify-backup-code": { window: 60, max: 10 },
    },
  },
  advanced: {
    useSecureCookies: (process.env.APP_URL ?? "").startsWith("https://"),
    defaultCookieAttributes: { sameSite: "lax", httpOnly: true },
  },
  databaseHooks: {
    session: {
      create: {
        before: async (newSession) => {
          const [row] = await db.select({ active: user.active }).from(user).where(eq(user.id, newSession.userId));
          if (!row?.active) {
            throw new APIError("FORBIDDEN", {
              message: "This account is deactivated.",
            });
          }
          return { data: newSession };
        },
      },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/username") return;
      const name = usernameFromBody(ctx.body);
      if (!name) return;
      const s = await getSettings(db);
      const failures = await countRecent(db, signInFailureKey(name), s.signin_lock_min * 60, await dbNow(db));
      if (failures >= s.signin_max_failures) {
        throw new APIError("TOO_MANY_REQUESTS", {
          message: `Too many failed attempts. Try again in ${s.signin_lock_min} minutes.`,
          code: "RATE_LIMITED",
        });
      }
    }),
    after: createAuthMiddleware(async (ctx) => {
      if (ctx.path !== "/sign-in/username") return;
      const name = usernameFromBody(ctx.body);
      if (!name) return;
      const returned = ctx.context.returned;
      if (isAPIError(returned)) {
        await hitRateLimit(db, signInFailureKey(name), Number.MAX_SAFE_INTEGER, 60, await dbNow(db));
      } else {
        await clearKey(db, signInFailureKey(name));
      }
    }),
  },
  plugins: [
    username({
      minUsernameLength: 3,
      maxUsernameLength: 32,
      usernameValidator: (value) => USERNAME_PATTERN.test(value),
    }),
    twoFactor({ issuer: "Arnic DTR" }),
    nextCookies(),
  ],
});

export type Auth = typeof auth;
