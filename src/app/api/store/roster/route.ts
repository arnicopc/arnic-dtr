import { storeRoute } from "@/server/http";
import { fail } from "@/server/errors";
import { getOwnActiveSession } from "@/server/services/sessions";
import { sessionRoster } from "@/server/services/views";

export const GET = storeRoute(async (req, { actor, meta }) => {
  const { session } = await getOwnActiveSession({ actor, meta });
  if (!session) fail("SESSION_INACTIVE", "The store QR session has ended. Starting a new one.");
  const since = new URL(req.url).searchParams.get("since");
  return sessionRoster({ actor, meta }, session.id, since ? new Date(since) : undefined);
});
