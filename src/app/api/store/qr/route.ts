import { storeRoute } from "@/server/http";
import { fail } from "@/server/errors";
import { getOwnActiveSession, issueQrToken } from "@/server/services/sessions";

export const GET = storeRoute(async (_req, { actor, meta }) => {
  const { session } = await getOwnActiveSession({ actor, meta });
  if (!session) fail("SESSION_INACTIVE", "The store QR session has ended. Starting a new one.");
  return { sessionId: session.id, ...(await issueQrToken({ actor, meta }, session.id)) };
});
