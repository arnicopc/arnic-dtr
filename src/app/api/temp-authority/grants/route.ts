import { route, parseJson } from "@/server/http";
import { directGrant, directGrantSchema } from "@/server/services/temp-authority";

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { grant: await directGrant({ actor, meta }, await parseJson(req, directGrantSchema)) },
    { status: 201 },
  ),
);
