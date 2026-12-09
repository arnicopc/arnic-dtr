import "server-only";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "./db";
import { storeDevicePairings, user, workplaces, type StoreDevicePairing } from "./db/schema";
import { sha256 } from "./crypto";
import { toActor, type Actor } from "./auth/actor";
import { NO_ACCESS } from "./access";

export type StoreAuth = {
  actor: Actor;
  pairing: StoreDevicePairing;
  workplaceId: string;
  workplaceName: string;
  timezone: string;
};

/**
 * Resolves a store device from its browser's pairing cookie (D-41): the pairing must be active, the device
 * enabled and still a store device, and its workplace active. The actor never holds permissions.
 */
export async function authenticateStore(token: string | null): Promise<StoreAuth | null> {
  if (!token || token.length < 32) return null;
  const [row] = await db
    .select({ pairing: storeDevicePairings, device: user, workplace: workplaces })
    .from(storeDevicePairings)
    .innerJoin(user, eq(user.id, storeDevicePairings.storeDeviceId))
    .innerJoin(workplaces, eq(workplaces.id, user.homeWorkplaceId))
    .where(and(eq(storeDevicePairings.tokenHash, sha256(token)), isNull(storeDevicePairings.endedAt)));
  if (!row || !row.device.isStoreDevice || !row.device.active || !row.workplace.active) return null;
  return {
    actor: toActor(row.device, NO_ACCESS),
    pairing: row.pairing,
    workplaceId: row.workplace.id,
    workplaceName: row.workplace.name,
    timezone: row.workplace.timezone,
  };
}
