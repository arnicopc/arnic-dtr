import { route, parseJson } from "@/server/http";
import { createRun, createRunSchema, payrollOverview } from "@/server/services/payroll-runs";

export const GET = route(async (_req, { actor, meta }) => payrollOverview({ actor, meta }));

export const POST = route(async (req, { actor, meta }) =>
  Response.json({ run: await createRun({ actor, meta }, await parseJson(req, createRunSchema)) }, { status: 201 }),
);
