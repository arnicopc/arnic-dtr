import { route, parseJson } from "@/server/http";
import { cancelHoliday, cancelSchema } from "@/server/services/schedules";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { reason } = await parseJson(req, cancelSchema);
  return { holiday: await cancelHoliday({ actor, meta }, params.id, reason) };
});
