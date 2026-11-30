import { route, parseJson } from "@/server/http";
import { createDutyAssignment, createDutySchema, listDutyAssignments } from "@/server/services/duty";

export const GET = route(async (req, { actor, meta }) => {
  const sp = new URL(req.url).searchParams;
  const from = sp.get("from") ? new Date(sp.get("from")!) : new Date(Date.now() - 86400 * 1000);
  const to = sp.get("to") ? new Date(sp.get("to")!) : new Date(from.getTime() + 14 * 86400 * 1000);
  return { assignments: await listDutyAssignments({ actor, meta }, { from, to }) };
});

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { assignment: await createDutyAssignment({ actor, meta }, await parseJson(req, createDutySchema)) },
    { status: 201 },
  ),
);
