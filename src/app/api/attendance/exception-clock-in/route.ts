import { route, parseJson } from "@/server/http";
import { exceptionClockIn, exceptionSchema } from "@/server/services/exceptions";

export const POST = route(async (req, { actor, meta }) =>
  Response.json(await exceptionClockIn({ actor, meta }, await parseJson(req, exceptionSchema)), { status: 201 }),
);
