import { and, eq, isNull } from "drizzle-orm";
import type { DbOrTx } from "./db";
import { fail } from "./errors";
import { permissionGrants, user, workplaces } from "./db/schema";
import {
  PAGE_VIEW_PERMISSIONS,
  PERMISSION_KEYS,
  type OversightPage,
  type Permission,
} from "@/lib/permissions-catalogue";

export type Scope = "all" | ReadonlySet<string>;

/** A person's effective access: superuser, or the union of their active grants. */
export type Access = {
  superuser: boolean;
  grants: ReadonlyMap<Permission, Scope>;
};

export const NO_ACCESS: Access = { superuser: false, grants: new Map() };

export async function loadAccess(db: DbOrTx, userId: string): Promise<Access> {
  const [u] = await db
    .select({ superuser: user.isSuperuser, active: user.active })
    .from(user)
    .where(eq(user.id, userId));
  if (!u?.active) return NO_ACCESS;
  if (u.superuser) return { superuser: true, grants: new Map() };
  const rows = await db
    .select({ permission: permissionGrants.permission, workplaceId: permissionGrants.workplaceId })
    .from(permissionGrants)
    .where(and(eq(permissionGrants.userId, userId), isNull(permissionGrants.revokedAt)));
  const grants = new Map<Permission, "all" | Set<string>>();
  for (const r of rows) {
    const p = r.permission as Permission;
    const current = grants.get(p);
    if (r.workplaceId === null) grants.set(p, "all");
    else if (current !== "all") grants.set(p, new Set([...(current ?? []), r.workplaceId]));
  }
  return { superuser: false, grants };
}

/** Whether the person holds a permission for a workplace (or, for organisation-wide permissions, at all). */
export function can(access: Access, permission: Permission, workplaceId?: string | null): boolean {
  if (access.superuser) return true;
  const scope = access.grants.get(permission);
  if (!scope) return false;
  if (scope === "all") return true;
  return !!workplaceId && scope.has(workplaceId);
}

/** Whether the person holds a permission anywhere. */
export function canAnywhere(access: Access, permission: Permission): boolean {
  return access.superuser || access.grants.has(permission);
}

export function holdsAnyPermission(access: Access): boolean {
  return access.superuser || access.grants.size > 0;
}

/** Union of scopes for any of the given permissions. */
export function scopeOf(access: Access, permissions: readonly Permission[]): Scope {
  if (access.superuser) return "all";
  const ids = new Set<string>();
  for (const p of permissions) {
    const s = access.grants.get(p);
    if (s === "all") return "all";
    if (s) for (const id of s) ids.add(id);
  }
  return ids;
}

export function pageScope(access: Access, page: OversightPage): Scope {
  return scopeOf(access, PAGE_VIEW_PERMISSIONS[page]);
}

export function canViewPage(access: Access, page: OversightPage): boolean {
  const s = pageScope(access, page);
  return s === "all" || s.size > 0;
}

/** Resolves a scope to concrete workplace ids, for queries. */
export async function scopeIds(db: DbOrTx, scope: Scope): Promise<string[]> {
  if (scope !== "all") return [...scope];
  const rows = await db.select({ id: workplaces.id }).from(workplaces);
  return rows.map((r) => r.id);
}

/** Plain, serialisable form of a scope for client components. */
export function scopeForClient(scope: Scope): "all" | string[] {
  return scope === "all" ? "all" : [...scope];
}

export function isPermission(value: string): value is Permission {
  return (PERMISSION_KEYS as string[]).includes(value);
}

/** Refuses with FORBIDDEN unless the user currently holds the permission (re-read from the database). */
export async function assertCan(db: DbOrTx, userId: string, permission: Permission, workplaceId?: string | null) {
  if (!can(await loadAccess(db, userId), permission, workplaceId)) {
    fail("FORBIDDEN", "You don't have permission to do this here.");
  }
}
