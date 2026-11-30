import { route, parseJson } from "@/server/http";
import { cancelAssignment, cancelSchema } from "@/server/services/schedules";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { reason } = await parseJson(req, cancelSchema);
  return { assignment: await cancelAssignment({ actor, meta }, params.id, reason) };
});
