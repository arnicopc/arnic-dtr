import { route, parseJson } from "@/server/http";
import { leaveOverview, recordLeave, recordLeaveSchema } from "@/server/services/leave";

export const GET = route(async (req, { actor, meta }) => {
  const year = Number(new URL(req.url).searchParams.get("year")) || new Date().getUTCFullYear();
  return leaveOverview({ actor, meta }, year);
});

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { leave: await recordLeave({ actor, meta }, await parseJson(req, recordLeaveSchema)) },
    { status: 201 },
  ),
);
