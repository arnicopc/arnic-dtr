import { and, asc, desc, eq, ilike, isNull, ne, or, sql } from "drizzle-orm";
import { hashPassword } from "better-auth/crypto";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import {
  account,
  permissionGrants,
  privacyNoticeAcceptances,
  privacyNotices,
  session as sessionTable,
  user,
  userPhotos,
  workplaces,
} from "../db/schema";
import { audit } from "../audit";
import { USERNAME_PATTERN } from "../auth/auth";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { can } from "../access";
import type { Permission } from "@/lib/permissions-catalogue";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";
import { peopleOnly } from "../people";

const roleEnum = z.enum(["employee", "manager", "admin"]);

export const createUserSchema = z.object({
  username: z.string().trim().regex(USERNAME_PATTERN, "Use 3–32 letters, numbers, dots, dashes or underscores."),
  name: z.string().trim().min(2).max(120),
  email: z.email().optional().or(z.literal("")),
  password: z.string().min(10, "Use at least 10 characters."),
  /** A display title only; what someone can do comes from their permissions. */
  role: roleEnum.default("employee"),
  isLeadEligible: z.boolean().default(false),
  tempVerifierEligible: z.boolean().default(true),
  homeWorkplaceId: z.uuid().nullish(),
});

export const updateUserSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  role: roleEnum.optional(),
  isLeadEligible: z.boolean().optional(),
  tempVerifierEligible: z.boolean().optional(),
  homeWorkplaceId: z.uuid().nullish(),
  active: z.boolean().optional(),
  reason: z.string().trim().min(3, "A reason is required.").max(500),
});

const userView = (u: typeof user.$inferSelect) => ({
  id: u.id,
  username: u.username,
  name: u.name,
  email: u.email,
  role: u.role,
  isSuperuser: u.isSuperuser,
  isLeadEligible: u.isLeadEligible,
  tempVerifierEligible: u.tempVerifierEligible,
  homeWorkplaceId: u.homeWorkplaceId,
  active: u.active,
  twoFactorEnabled: !!u.twoFactorEnabled,
  createdAt: u.createdAt,
});

async function requireOrgPermission(ctx: ServiceCtx, permission: Permission) {
  enforce(permitted(can(await accessOf(db, ctx), permission)));
}

/** Creates a user with a credential account. Used by the user-management service and by seed scripts. */
export async function createUserRecord(conn: DbOrTx, input: z.output<typeof createUserSchema>) {
  const username = input.username.toLowerCase();
  const [existing] = await conn.select({ id: user.id }).from(user).where(eq(user.username, username));
  if (existing)
    fail("VALIDATION", "That employee number is already in use.", [{ path: "username", message: "Already in use." }]);
  if (input.role === "admin" && input.isLeadEligible) fail("VALIDATION", "Administrators cannot be leads.");
  const id = randomUUID();
  const email = input.email || `${username}@users.arnic-dtr.invalid`;
  const [row] = await conn
    .insert(user)
    .values({
      id,
      name: input.name,
      email,
      emailVerified: false,
      username,
      displayUsername: input.username,
      role: input.role,
      isLeadEligible: input.isLeadEligible,
      tempVerifierEligible: input.tempVerifierEligible,
      homeWorkplaceId: input.homeWorkplaceId ?? null,
    })
    .returning();
  await conn.insert(account).values({
    id: randomUUID(),
    accountId: id,
    providerId: "credential",
    userId: id,
    password: await hashPassword(input.password),
  });
  return row;
}

export async function createUser(ctx: ServiceCtx, input: z.input<typeof createUserSchema>) {
  await requireOrgPermission(ctx, "users.manage");
  const data = createUserSchema.parse(input);
  return db.transaction(async (tx) => {
    const row = await createUserRecord(tx, data);
    await audit(tx, auditActor(ctx), {
      action: "user.create",
      entityType: "user",
      entityId: row.id,
      after: userView(row),
      ...auditMeta(ctx),
    });
    return userView(row);
  });
}

export async function updateUser(ctx: ServiceCtx, id: string, input: z.input<typeof updateUserSchema>) {
  await requireOrgPermission(ctx, "users.manage");
  const data = updateUserSchema.parse(input);
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(user).where(eq(user.id, id)).for("update");
    // Store devices (D-41) are managed only from the store devices screen.
    if (!before || before.isStoreDevice) fail("NOT_FOUND", "User not found.");
    if (id === ctx.actor.id && data.active === false) fail("FORBIDDEN", "You cannot deactivate your own account.");
    if (data.active === false && before.isSuperuser) await assertAnotherSuperuser(tx, id);
    const role = data.role ?? before.role;
    const isLeadEligible = data.isLeadEligible ?? before.isLeadEligible;
    if (role === "admin" && isLeadEligible) fail("VALIDATION", "Administrators cannot be leads.");
    const [row] = await tx
      .update(user)
      .set({
        name: data.name ?? before.name,
        role,
        isLeadEligible,
        tempVerifierEligible: data.tempVerifierEligible ?? before.tempVerifierEligible,
        homeWorkplaceId: data.homeWorkplaceId === undefined ? before.homeWorkplaceId : data.homeWorkplaceId,
        active: data.active ?? before.active,
        updatedAt: new Date(),
      })
      .where(eq(user.id, id))
      .returning();
    if (data.active === false) await tx.delete(sessionTable).where(eq(sessionTable.userId, id));
    await audit(tx, auditActor(ctx), {
      action: data.active === false ? "user.deactivate" : "user.update",
      entityType: "user",
      entityId: id,
      before: userView(before),
      after: userView(row),
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return userView(row);
  });
}

/** Refuses when `userId` is the last active superuser. Call inside a transaction. */
export async function assertAnotherSuperuser(conn: DbOrTx, userId: string) {
  const others = await conn
    .select({ id: user.id })
    .from(user)
    .where(and(eq(user.isSuperuser, true), eq(user.active, true), ne(user.id, userId)))
    .for("update");
  if (others.length === 0) {
    fail("FORBIDDEN", "This is the last active superuser. Make someone else a superuser first.");
  }
}

export async function listUsers(ctx: ServiceCtx, q?: string) {
  await requireOrgPermission(ctx, "users.manage");
  const rows = await db
    .select()
    .from(user)
    .where(and(peopleOnly(), q ? or(ilike(user.name, `%${q}%`), ilike(user.username, `%${q}%`)) : undefined))
    .orderBy(asc(user.name))
    .limit(500);
  const counts = await db
    .select({ userId: permissionGrants.userId, n: sql<number>`count(*)::int` })
    .from(permissionGrants)
    .where(isNull(permissionGrants.revokedAt))
    .groupBy(permissionGrants.userId);
  return rows.map((u) => ({ ...userView(u), activeGrants: counts.find((c) => c.userId === u.id)?.n ?? 0 }));
}

export async function setUserPhoto(ctx: ServiceCtx, userId: string, file: { type: string; bytes: Buffer }) {
  await requireOrgPermission(ctx, "users.manage");
  if (!["image/jpeg", "image/png", "image/webp"].includes(file.type))
    fail("VALIDATION", "Use a JPEG, PNG or WebP image.");
  if (file.bytes.length > 200 * 1024) fail("VALIDATION", "The photo must be 200 KB or smaller.");
  await db.transaction(async (tx) => {
    const [u] = await tx.select({ id: user.id }).from(user).where(eq(user.id, userId));
    if (!u) fail("NOT_FOUND", "User not found.");
    await tx
      .insert(userPhotos)
      .values({ userId, contentType: file.type, data: file.bytes })
      .onConflictDoUpdate({
        target: userPhotos.userId,
        set: { contentType: file.type, data: file.bytes, updatedAt: new Date() },
      });
    await audit(tx, auditActor(ctx), { action: "user.photo", entityType: "user", entityId: userId, ...auditMeta(ctx) });
  });
}

export async function getUserPhoto(userId: string) {
  const [row] = await db.select().from(userPhotos).where(eq(userPhotos.userId, userId));
  return row ?? null;
}

// ---------------------------------------------------------------------------
// Workplaces
// ---------------------------------------------------------------------------

export const workplaceSchema = z.object({
  name: z.string().trim().min(2).max(120),
  timezone: z
    .string()
    .refine((tz) => Intl.supportedValuesOf("timeZone").includes(tz) || tz === "UTC", "Unknown timezone.")
    .default("Asia/Manila"),
  latitude: z.number().min(-90).max(90),
  longitude: z.number().min(-180).max(180),
  geofenceRadiusM: z.number().int().min(10).max(5000).default(100),
  active: z.boolean().default(true),
});

export async function listWorkplaces() {
  return db.select().from(workplaces).orderBy(asc(workplaces.name));
}

export async function createWorkplace(ctx: ServiceCtx, input: z.input<typeof workplaceSchema>) {
  await requireOrgPermission(ctx, "workplaces.manage");
  const data = workplaceSchema.parse(input);
  return db.transaction(async (tx) => {
    const [row] = await tx.insert(workplaces).values(data).returning();
    await audit(tx, auditActor(ctx), {
      action: "workplace.create",
      entityType: "workplace",
      entityId: row.id,
      after: row,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function updateWorkplace(
  ctx: ServiceCtx,
  id: string,
  input: Partial<z.input<typeof workplaceSchema>> & { reason: string },
) {
  await requireOrgPermission(ctx, "workplaces.manage");
  const data = workplaceSchema.partial().parse(input);
  if (!input.reason?.trim()) fail("VALIDATION", "A reason is required.");
  return db.transaction(async (tx) => {
    const [before] = await tx.select().from(workplaces).where(eq(workplaces.id, id)).for("update");
    if (!before) fail("NOT_FOUND", "Workplace not found.");
    const [row] = await tx.update(workplaces).set(data).where(eq(workplaces.id, id)).returning();
    await audit(tx, auditActor(ctx), {
      action: "workplace.update",
      entityType: "workplace",
      entityId: id,
      before,
      after: row,
      reason: input.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

// ---------------------------------------------------------------------------
// Privacy notices
// ---------------------------------------------------------------------------

export const noticeSchema = z.object({
  version: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9._-]{1,32}$/, "Use a short version label such as 2026-11 or v2."),
  bodyMd: z.string().trim().min(50, "The notice is too short."),
});

export async function publishNotice(ctx: ServiceCtx, input: z.input<typeof noticeSchema>) {
  await requireOrgPermission(ctx, "privacy.manage");
  const data = noticeSchema.parse(input);
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(privacyNotices).where(eq(privacyNotices.version, data.version));
    if (existing) fail("VALIDATION", "That version already exists. Published notices cannot be changed.");
    const [row] = await tx
      .insert(privacyNotices)
      .values({ ...data, publishedBy: ctx.actor.id })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "privacy_notice.publish",
      entityType: "privacy_notice",
      entityId: row.version,
      after: { version: row.version },
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function listNotices() {
  return db.select().from(privacyNotices).orderBy(desc(privacyNotices.publishedAt));
}

export async function currentNotice() {
  const [row] = await db.select().from(privacyNotices).orderBy(desc(privacyNotices.publishedAt)).limit(1);
  return row ?? null;
}

export async function acceptNotice(ctx: ServiceCtx, version: string) {
  const current = await currentNotice();
  if (!current || current.version !== version) fail("VALIDATION", "Please accept the current version of the notice.");
  await db.transaction(async (tx) => {
    await tx
      .insert(privacyNoticeAcceptances)
      .values({ userId: ctx.actor.id, noticeVersion: version })
      .onConflictDoNothing();
    await audit(tx, auditActor(ctx), {
      action: "privacy_notice.accept",
      entityType: "privacy_notice",
      entityId: version,
      ...auditMeta(ctx),
    });
  });
}
