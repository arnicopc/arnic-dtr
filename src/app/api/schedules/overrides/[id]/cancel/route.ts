import { route, parseJson } from "@/server/http";
import { cancelOverride, cancelSchema } from "@/server/services/schedules";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { reason } = await parseJson(req, cancelSchema);
  return { override: await cancelOverride({ actor, meta }, params.id, reason) };
});
