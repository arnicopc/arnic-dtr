import type { Actor } from "../auth/actor";
import type { RequestMeta } from "../http";
import type { AuditActor } from "../audit";
import { loadAccess, type Access } from "../access";
import type { DbOrTx } from "../db";

export type ServiceCtx = {
  actor: Actor;
  meta?: Partial<RequestMeta>;
  /** Tests inject a fixed time; production always uses the database clock. */
  now?: Date;
};

export const auditActor = (ctx: ServiceCtx): AuditActor => ({
  id: ctx.actor.id,
  role: ctx.actor.role,
});

export const auditMeta = (ctx: ServiceCtx) => ({
  requestId: ctx.meta?.requestId ?? null,
  ip: ctx.meta?.ip ?? null,
});

/** The actor's current permissions, read fresh so a revocation applies to the very next request. */
export const accessOf = (conn: DbOrTx, ctx: ServiceCtx): Promise<Access> => loadAccess(conn, ctx.actor.id);
