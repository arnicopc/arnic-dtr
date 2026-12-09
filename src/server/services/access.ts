import { and, asc, desc, eq, inArray, isNull, or } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type DbOrTx } from "../db";
import { permissionGrants, user, workplaces } from "../db/schema";
import { audit } from "../audit";
import { canAnywhere } from "../access";
import { dbNow } from "../clock";
import { fail } from "../errors";
import { canChangeAccess, enforce, permitted } from "../policies";
import { lockEmployee } from "../tx";
import { PERMISSIONS, PERMISSION_KEYS, type Permission } from "@/lib/permissions-catalogue";
import { assertAnotherSuperuser } from "./admin";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

const granter = alias(user, "granter");
const revoker = alias(user, "revoker");

const permissionEnum = z.enum(PERMISSION_KEYS as [Permission, ...Permission[]]);
const reason = z.string().trim().min(3, "A reason is required.").max(500);

export const grantSchema = z.object({
  permissions: z.array(permissionEnum).min(1, "Choose at least one permission."),
  scope: z.union([z.literal("all"), z.array(z.uuid()).min(1, "Choose at least one workplace.")]),
  reason,
});

export const revokeSchema = z.object({ grantId: z.uuid(), reason });

export const superuserSchema = z.object({ value: z.boolean(), reason });

/** Inserts grants without permission checks. For migrations, seeds and tests; services go through grantAccess(). */
export async function insertGrants(
  conn: DbOrTx,
  g: {
    userId: string;
    permissions: readonly Permission[];
    workplaceIds: string[] | null;
    grantedBy: string;
    reason: string;
  },
) {
  const scopes = g.workplaceIds ?? [null];
  const values = g.permissions.flatMap((permission) =>
    (PERMISSIONS[permission].orgWide ? [null] : scopes).map((workplaceId) => ({
      userId: g.userId,
      permission,
      workplaceId,
      grantedBy: g.grantedBy,
      reason: g.reason,
    })),
  );
  if (!values.length) return [];
  return conn.insert(permissionGrants).values(values).onConflictDoNothing().returning();
}

async function requireAccessReader(ctx: ServiceCtx) {
  const access = await accessOf(db, ctx);
  enforce(
    permitted(
      access.superuser || canAnywhere(access, "users.manage"),
      "Only superusers and user managers can see access.",
    ),
  );
  return access;
}

export async function getUserAccess(ctx: ServiceCtx, userId: string) {
  const viewer = await requireAccessReader(ctx);
  const [target] = await db
    .select({
      id: user.id,
      name: user.name,
      username: user.username,
      isSuperuser: user.isSuperuser,
      active: user.active,
      twoFactorEnabled: user.twoFactorEnabled,
    })
    .from(user)
    .where(eq(user.id, userId));
  if (!target) fail("NOT_FOUND", "User not found.");
  const rows = await db
    .select({
      grant: permissionGrants,
      workplaceName: workplaces.name,
      grantedByName: granter.name,
      revokedByName: revoker.name,
    })
    .from(permissionGrants)
    .leftJoin(workplaces, eq(workplaces.id, permissionGrants.workplaceId))
    .innerJoin(granter, eq(granter.id, permissionGrants.grantedBy))
    .leftJoin(revoker, eq(revoker.id, permissionGrants.revokedBy))
    .where(eq(permissionGrants.userId, userId))
    .orderBy(desc(permissionGrants.grantedAt));
  const view = (r: (typeof rows)[number]) => ({
    id: r.grant.id,
    permission: r.grant.permission as Permission,
    workplaceId: r.grant.workplaceId,
    workplaceName: r.workplaceName ?? "All workplaces",
    grantedBy: r.grantedByName,
    grantedAt: r.grant.grantedAt.toISOString(),
    reason: r.grant.reason,
    revokedBy: r.revokedByName,
    revokedAt: r.grant.revokedAt?.toISOString() ?? null,
    revokeReason: r.grant.revokeReason,
  });
  return {
    user: { ...target, twoFactorEnabled: !!target.twoFactorEnabled },
    active: rows.filter((r) => !r.grant.revokedAt).map(view),
    history: rows.filter((r) => r.grant.revokedAt).map(view),
    canEdit: viewer.superuser && userId !== ctx.actor.id,
    isSelf: userId === ctx.actor.id,
  };
}

/** Everyone who is a superuser or holds any active grant, with their permissions and scopes. */
export async function listWhoHasAccess(ctx: ServiceCtx) {
  await requireAccessReader(ctx);
  const people = await db
    .select({
      id: user.id,
      name: user.name,
      username: user.username,
      role: user.role,
      isSuperuser: user.isSuperuser,
      active: user.active,
    })
    .from(user)
    .where(
      or(
        eq(user.isSuperuser, true),
        inArray(
          user.id,
          db.select({ id: permissionGrants.userId }).from(permissionGrants).where(isNull(permissionGrants.revokedAt)),
        ),
      ),
    )
    .orderBy(asc(user.name));
  const grants = people.length
    ? await db
        .select({
          userId: permissionGrants.userId,
          permission: permissionGrants.permission,
          workplaceName: workplaces.name,
          grantedByName: granter.name,
          grantedAt: permissionGrants.grantedAt,
        })
        .from(permissionGrants)
        .leftJoin(workplaces, eq(workplaces.id, permissionGrants.workplaceId))
        .innerJoin(granter, eq(granter.id, permissionGrants.grantedBy))
        .where(
          and(
            isNull(permissionGrants.revokedAt),
            inArray(
              permissionGrants.userId,
              people.map((p) => p.id),
            ),
          ),
        )
    : [];
  return people.map((p) => ({
    ...p,
    grants: grants
      .filter((g) => g.userId === p.id)
      .map((g) => ({
        permission: g.permission as Permission,
        workplaceName: g.workplaceName ?? "All workplaces",
        grantedBy: g.grantedByName,
        grantedAt: g.grantedAt.toISOString(),
      })),
  }));
}

export async function grantAccess(ctx: ServiceCtx, userId: string, input: z.input<typeof grantSchema>) {
  const data = grantSchema.parse(input);
  return db.transaction(async (tx) => {
    enforce(canChangeAccess(ctx.actor, await accessOf(tx, ctx), userId));
    const target = await lockEmployee(tx, userId);
    if (!target.active) fail("INVALID_STATE", "This account is deactivated.");
    if (data.scope !== "all") {
      const orgWide = data.permissions.filter((p) => PERMISSIONS[p].orgWide);
      if (orgWide.length) {
        fail(
          "VALIDATION",
          `${orgWide.map((p) => PERMISSIONS[p].label).join(", ")} can only be given for all workplaces.`,
        );
      }
      const known = await tx.select({ id: workplaces.id }).from(workplaces).where(inArray(workplaces.id, data.scope));
      if (known.length !== new Set(data.scope).size) fail("VALIDATION", "One of the chosen workplaces doesn't exist.");
    }
    const created = await insertGrants(tx, {
      userId,
      permissions: data.permissions,
      workplaceIds: data.scope === "all" ? null : data.scope,
      grantedBy: ctx.actor.id,
      reason: data.reason,
    });
    await audit(tx, auditActor(ctx), {
      action: "access.grant",
      entityType: "user",
      entityId: userId,
      after: { permissions: data.permissions, scope: data.scope, created: created.map((g) => g.id) },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return { created: created.length };
  });
}

export async function revokeAccess(ctx: ServiceCtx, userId: string, input: z.input<typeof revokeSchema>) {
  const data = revokeSchema.parse(input);
  return db.transaction(async (tx) => {
    enforce(canChangeAccess(ctx.actor, await accessOf(tx, ctx), userId));
    await lockEmployee(tx, userId);
    const now = ctx.now ?? (await dbNow(tx));
    const [row] = await tx
      .update(permissionGrants)
      .set({ revokedAt: now, revokedBy: ctx.actor.id, revokeReason: data.reason })
      .where(
        and(
          eq(permissionGrants.id, data.grantId),
          eq(permissionGrants.userId, userId),
          isNull(permissionGrants.revokedAt),
        ),
      )
      .returning();
    if (!row) fail("NOT_FOUND", "That permission isn't active for this person.");
    await audit(tx, auditActor(ctx), {
      action: "access.revoke",
      entityType: "user",
      entityId: userId,
      before: { grantId: row.id, permission: row.permission, workplaceId: row.workplaceId },
      after: { revokedAt: now },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return row;
  });
}

export async function setSuperuser(ctx: ServiceCtx, userId: string, input: z.input<typeof superuserSchema>) {
  const data = superuserSchema.parse(input);
  return db.transaction(async (tx) => {
    enforce(canChangeAccess(ctx.actor, await accessOf(tx, ctx), userId));
    const target = await lockEmployee(tx, userId);
    if (target.isStoreDevice) fail("NOT_FOUND", "User not found.");
    if (target.isSuperuser === data.value) return { isSuperuser: data.value };
    if (data.value && !target.active) fail("INVALID_STATE", "This account is deactivated.");
    if (!data.value) await assertAnotherSuperuser(tx, userId);
    await tx.update(user).set({ isSuperuser: data.value, updatedAt: new Date() }).where(eq(user.id, userId));
    await audit(tx, auditActor(ctx), {
      action: data.value ? "access.superuser_grant" : "access.superuser_revoke",
      entityType: "user",
      entityId: userId,
      before: { isSuperuser: target.isSuperuser },
      after: { isSuperuser: data.value },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return { isSuperuser: data.value };
  });
}
