import { route, parseJson } from "@/server/http";
import { assignSchedule, assignSchema } from "@/server/services/schedules";

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { assignment: await assignSchedule({ actor, meta }, await parseJson(req, assignSchema)) },
    { status: 201 },
  ),
);
