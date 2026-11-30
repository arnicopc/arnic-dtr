import { route, parseJson } from "@/server/http";
import { startSession, startSessionSchema, getOwnActiveSession } from "@/server/services/sessions";

export const POST = route(async (req, { actor, meta }) => {
  const body = await parseJson(req, startSessionSchema);
  const { session, flags } = await startSession({ actor, meta }, body);
  return Response.json(
    { sessionId: session.id, authorityType: session.authorityType, authorityEndsAt: session.authorityEndsAt, flags },
    { status: 201 },
  );
});

export const GET = route(async (_req, { actor, meta }) => {
  const { session } = await getOwnActiveSession({ actor, meta });
  return { session };
});
