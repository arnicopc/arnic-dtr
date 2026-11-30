import { route, parseJson } from "@/server/http";
import { addPayTableVersion, listPayTables, newVersionSchema } from "@/server/services/pay-tables";

export const GET = route(async (_req, { actor, meta }) =>
  listPayTables({ actor, meta }, new Date().toISOString().slice(0, 10)),
);

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { version: await addPayTableVersion({ actor, meta }, await parseJson(req, newVersionSchema)) },
    { status: 201 },
  ),
);
