import { route, parseJson } from "@/server/http";
import { exceptionClockOut, exceptionSchema } from "@/server/services/exceptions";

export const POST = route(async (req, { actor, meta }) =>
  Response.json(await exceptionClockOut({ actor, meta }, await parseJson(req, exceptionSchema)), { status: 201 }),
);
