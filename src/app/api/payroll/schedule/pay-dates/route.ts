import { route, parseJson } from "@/server/http";
import { changePayDate, payDateSchema } from "@/server/services/pay-schedule";

export const POST = route(async (req, { actor, meta }) =>
  Response.json({ change: await changePayDate({ actor, meta }, await parseJson(req, payDateSchema)) }, { status: 201 }),
);
