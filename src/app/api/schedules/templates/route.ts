import { route, parseJson } from "@/server/http";
import { createTemplate, listTemplates, templateSchema } from "@/server/services/schedules";

export const GET = route(async () => ({ templates: await listTemplates() }));

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { template: await createTemplate({ actor, meta }, await parseJson(req, templateSchema)) },
    { status: 201 },
  ),
);
