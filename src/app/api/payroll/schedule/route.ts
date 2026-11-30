import { route, parseJson } from "@/server/http";
import { addScheduleVersion, newScheduleSchema, payScheduleOverview } from "@/server/services/pay-schedule";

export const GET = route(async (_req, { actor, meta }) =>
  payScheduleOverview({ actor, meta }, new Date().toISOString().slice(0, 10)),
);

export const POST = route(async (req, { actor, meta }) =>
  Response.json(await addScheduleVersion({ actor, meta }, await parseJson(req, newScheduleSchema)), { status: 201 }),
);
