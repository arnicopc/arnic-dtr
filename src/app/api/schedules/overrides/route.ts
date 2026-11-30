import { route, parseJson } from "@/server/http";
import { createOverride, overrideSchema } from "@/server/services/schedules";

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { override: await createOverride({ actor, meta }, await parseJson(req, overrideSchema)) },
    { status: 201 },
  ),
);
