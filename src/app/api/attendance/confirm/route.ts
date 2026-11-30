import { route, parseJson } from "@/server/http";
import { confirmAttendance, confirmSchema } from "@/server/services/attendance";

export const POST = route(async (req, { actor, meta }) => {
  const result = await confirmAttendance({ actor, meta }, await parseJson(req, confirmSchema));
  return Response.json(result, { status: result.duplicate ? 200 : 201 });
});
