import { route, parseJson } from "@/server/http";
import { fileOvertime, myOvertime, overtimeSchema } from "@/server/services/overtime";

export const GET = route(async (_req, { actor, meta }) => ({ requests: await myOvertime({ actor, meta }) }));

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { request: await fileOvertime({ actor, meta }, await parseJson(req, overtimeSchema)) },
    { status: 201 },
  ),
);
