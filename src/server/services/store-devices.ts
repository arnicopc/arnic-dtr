import { randomBytes, randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import { db, type Tx } from "../db";
import { storeDevicePairings, user, verificationSessions, workplaces } from "../db/schema";
import { audit } from "../audit";
import { can, scopeIds, scopeOf } from "../access";
import { dbNow } from "../clock";
import { randomToken, sha256 } from "../crypto";
import { fail } from "../errors";
import { enforce, permitted } from "../policies";
import { evaluateGeofence } from "@/lib/geo";
import { describePhone } from "@/lib/user-agent";
import { locationSchema } from "./sessions";
import { accessOf, auditActor, auditMeta, type ServiceCtx } from "./context";

/** Store devices (D-41, BR-64): non-person verifiers that show a single-staff workplace's QR code. */

const pairer = alias(user, "pairer");

const name = z.string().trim().min(2, "Give the store device a name.").max(80);
const reason = z.string().trim().min(3, "A reason is required.").max(500);

export const createStoreDeviceSchema = z.object({ workplaceId: z.uuid(), name });
export const renameStoreDeviceSchema = z.object({ name });
export const pairStoreDeviceSchema = z.object({ location: locationSchema });
export const storeDeviceReasonSchema = z.object({ reason });

/** Locks a store device and checks the actor manages store devices at its workplace. */
async function lockDevice(tx: Tx, ctx: ServiceCtx, id: string) {
  const [device] = await tx.select().from(user).where(eq(user.id, id)).for("update");
  if (!device || !device.isStoreDevice) fail("NOT_FOUND", "Store device not found.");
  enforce(permitted(can(await accessOf(tx, ctx), "store_devices.manage", device.homeWorkplaceId)));
  return device;
}

async function endPairing(
  tx: Tx,
  ctx: ServiceCtx,
  deviceId: string,
  now: Date,
  endedReason: "unpaired" | "replaced" | "disabled",
  note: string | null,
) {
  const ended = await tx
    .update(storeDevicePairings)
    .set({ endedAt: now, endedReason, endedBy: ctx.actor.id, endedNote: note })
    .where(and(eq(storeDevicePairings.storeDeviceId, deviceId), isNull(storeDevicePairings.endedAt)))
    .returning({ id: storeDevicePairings.id });
  // Its QR code stops on the very next request.
  await tx
    .update(verificationSessions)
    .set({ endedAt: now, endReason: "revoked" })
    .where(and(eq(verificationSessions.verifierId, deviceId), isNull(verificationSessions.endedAt)));
  return ended.length > 0;
}

export async function createStoreDevice(ctx: ServiceCtx, input: z.input<typeof createStoreDeviceSchema>) {
  const data = createStoreDeviceSchema.parse(input);
  return db.transaction(async (tx) => {
    enforce(permitted(can(await accessOf(tx, ctx), "store_devices.manage", data.workplaceId)));
    const [workplace] = await tx.select().from(workplaces).where(eq(workplaces.id, data.workplaceId));
    if (!workplace || !workplace.active) fail("NOT_FOUND", "Workplace not found.");
    const id = randomUUID();
    const username = `store-${randomBytes(3).toString("hex")}`;
    const [device] = await tx
      .insert(user)
      .values({
        id,
        name: data.name,
        email: `${username}@store.arnic-dtr.invalid`,
        username,
        displayUsername: username,
        role: "employee",
        isStoreDevice: true,
        isLeadEligible: false,
        tempVerifierEligible: false,
        homeWorkplaceId: workplace.id,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "store_device.create",
      entityType: "user",
      entityId: id,
      after: { name: device.name, workplaceId: workplace.id },
      ...auditMeta(ctx),
    });
    return { id, name: device.name, workplaceId: workplace.id };
  });
}

export async function renameStoreDevice(ctx: ServiceCtx, id: string, input: z.input<typeof renameStoreDeviceSchema>) {
  const data = renameStoreDeviceSchema.parse(input);
  return db.transaction(async (tx) => {
    const device = await lockDevice(tx, ctx, id);
    await tx.update(user).set({ name: data.name, updatedAt: new Date() }).where(eq(user.id, id));
    await audit(tx, auditActor(ctx), {
      action: "store_device.rename",
      entityType: "user",
      entityId: id,
      before: { name: device.name },
      after: { name: data.name },
      ...auditMeta(ctx),
    });
    return { id, name: data.name };
  });
}

/**
 * Pairs the browser the actor is using as the store device's only browser (D-41). Any previous pairing ends.
 * Returns the cookie token; only its hash is stored. The location is recorded and shown on the store devices
 * screen; the session that starts right after flags a location outside the workplace (flags need a session).
 */
export async function pairStoreDevice(ctx: ServiceCtx, id: string, input: z.input<typeof pairStoreDeviceSchema>) {
  const data = pairStoreDeviceSchema.parse(input);
  return db.transaction(async (tx) => {
    const device = await lockDevice(tx, ctx, id);
    if (!device.active) fail("INVALID_STATE", "This store device is disabled. Enable it first.");
    const [workplace] = await tx.select().from(workplaces).where(eq(workplaces.id, device.homeWorkplaceId!));
    if (!workplace || !workplace.active) fail("NOT_FOUND", "Workplace not found.");
    const now = ctx.now ?? (await dbNow(tx));
    const replaced = await endPairing(tx, ctx, id, now, "replaced", "Set up on another computer");
    const geo = evaluateGeofence(data.location ?? null, workplace);
    const token = randomToken(32);
    const [pairing] = await tx
      .insert(storeDevicePairings)
      .values({
        storeDeviceId: id,
        tokenHash: sha256(token),
        pairedBy: ctx.actor.id,
        pairedAt: now,
        latitude: data.location?.lat ?? null,
        longitude: data.location?.lng ?? null,
        accuracyM: data.location?.accuracy ?? null,
        geoStatus: geo.status,
        userAgent: ctx.meta?.userAgent ?? null,
      })
      .returning();
    await audit(tx, auditActor(ctx), {
      action: "store_device.pair",
      entityType: "store_device_pairing",
      entityId: pairing.id,
      after: { storeDeviceId: id, geoStatus: geo.status, replacedPrevious: replaced },
      ...auditMeta(ctx),
    });
    return { token, pairingId: pairing.id, geoStatus: geo.status };
  });
}

export async function unpairStoreDevice(ctx: ServiceCtx, id: string, input: z.input<typeof storeDeviceReasonSchema>) {
  const data = storeDeviceReasonSchema.parse(input);
  return db.transaction(async (tx) => {
    await lockDevice(tx, ctx, id);
    const now = ctx.now ?? (await dbNow(tx));
    const ended = await endPairing(tx, ctx, id, now, "unpaired", data.reason);
    if (!ended) fail("INVALID_STATE", "This store device isn't set up on any computer.");
    await audit(tx, auditActor(ctx), {
      action: "store_device.unpair",
      entityType: "user",
      entityId: id,
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return { ok: true };
  });
}

export async function setStoreDeviceEnabled(
  ctx: ServiceCtx,
  id: string,
  enabled: boolean,
  input: z.input<typeof storeDeviceReasonSchema>,
) {
  const data = storeDeviceReasonSchema.parse(input);
  return db.transaction(async (tx) => {
    const device = await lockDevice(tx, ctx, id);
    if (device.active === enabled) return { active: enabled };
    const now = ctx.now ?? (await dbNow(tx));
    if (!enabled) await endPairing(tx, ctx, id, now, "disabled", data.reason);
    await tx.update(user).set({ active: enabled, updatedAt: now }).where(eq(user.id, id));
    await audit(tx, auditActor(ctx), {
      action: enabled ? "store_device.enable" : "store_device.disable",
      entityType: "user",
      entityId: id,
      before: { active: device.active },
      after: { active: enabled },
      reason: data.reason,
      ...auditMeta(ctx),
    });
    return { active: enabled };
  });
}

/** Store devices at workplaces in the actor's `store_devices.manage` scope, with their pairing and last session. */
export async function listStoreDevices(ctx: ServiceCtx) {
  const scope = scopeOf(await accessOf(db, ctx), ["store_devices.manage"]);
  if (scope !== "all" && scope.size === 0) fail("FORBIDDEN", "You don't have permission to manage store devices.");
  const ids = await scopeIds(db, scope);
  if (!ids.length) return [];
  const devices = await db
    .select({ device: user, workplaceName: workplaces.name })
    .from(user)
    .innerJoin(workplaces, eq(workplaces.id, user.homeWorkplaceId))
    .where(and(eq(user.isStoreDevice, true), inArray(user.homeWorkplaceId, ids)))
    .orderBy(asc(workplaces.name), asc(user.name));
  const deviceIds = devices.map((d) => d.device.id);
  const [pairings, sessions] = deviceIds.length
    ? await Promise.all([
        db
          .select({ p: storeDevicePairings, pairedByName: pairer.name })
          .from(storeDevicePairings)
          .innerJoin(pairer, eq(pairer.id, storeDevicePairings.pairedBy))
          .where(and(inArray(storeDevicePairings.storeDeviceId, deviceIds), isNull(storeDevicePairings.endedAt))),
        db
          .select()
          .from(verificationSessions)
          .where(inArray(verificationSessions.verifierId, deviceIds))
          .orderBy(desc(verificationSessions.startedAt)),
      ])
    : [[], []];
  return devices.map(({ device, workplaceName }) => {
    const pairing = pairings.find((x) => x.p.storeDeviceId === device.id);
    const last = sessions.find((x) => x.verifierId === device.id);
    return {
      id: device.id,
      name: device.name,
      workplaceId: device.homeWorkplaceId!,
      workplaceName,
      active: device.active,
      pairing: pairing
        ? {
            pairedAt: pairing.p.pairedAt.toISOString(),
            pairedByName: pairing.pairedByName,
            computer: describePhone(pairing.p.userAgent),
            geoStatus: pairing.p.geoStatus,
          }
        : null,
      lastSession: last
        ? {
            startedAt: last.startedAt.toISOString(),
            geoStatus: last.startGeoStatus,
            running: !last.endedAt,
          }
        : null,
    };
  });
}
