import { parseJson, storeRoute } from "@/server/http";
import { startStoreSession, storeSessionSchema } from "@/server/services/sessions";

/** The store device's paired browser starts its session, or gets the one already running (D-41). */
export const POST = storeRoute(async (req, { actor, meta, store }) => {
  const { session, flags, started } = await startStoreSession(
    { actor, meta },
    { pairingId: store.pairing.id, workplaceId: store.workplaceId },
    await parseJson(req, storeSessionSchema),
  );
  return {
    session: {
      id: session.id,
      workplaceName: store.workplaceName,
      timezone: store.timezone,
      deviceName: actor.name,
      authorityEndsAt: session.authorityEndsAt.toISOString(),
    },
    flags,
    started,
    serverTime: new Date().toISOString(),
  };
});
