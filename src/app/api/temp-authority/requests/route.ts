import { route, parseJson } from "@/server/http";
import { listPendingRequests, requestGrant, requestGrantSchema } from "@/server/services/temp-authority";

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { request: await requestGrant({ actor, meta }, await parseJson(req, requestGrantSchema)) },
    { status: 201 },
  ),
);

export const GET = route(async (_req, { actor, meta }) => ({ requests: await listPendingRequests({ actor, meta }) }));
