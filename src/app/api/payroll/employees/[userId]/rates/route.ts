import { route, parseJson } from "@/server/http";
import { addPayRate, rateSchema } from "@/server/services/pay-records";

export const POST = route<{ userId: string }>(async (req, { actor, meta, params }) =>
  Response.json(
    { rate: await addPayRate({ actor, meta }, params.userId, await parseJson(req, rateSchema)) },
    { status: 201 },
  ),
);
