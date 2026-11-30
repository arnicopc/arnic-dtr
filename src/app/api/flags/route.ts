import { route, parseJson } from "@/server/http";
import { flagEvent, verifierFlagSchema } from "@/server/services/review";

export const POST = route(async (req, { actor, meta }) => {
  const flag = await flagEvent({ actor, meta }, await parseJson(req, verifierFlagSchema));
  return Response.json({ flag }, { status: 201 });
});
