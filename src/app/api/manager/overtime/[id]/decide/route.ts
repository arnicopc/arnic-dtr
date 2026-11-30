import { route, parseJson } from "@/server/http";
import { decideOvertime, decideOvertimeSchema } from "@/server/services/overtime";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => ({
  request: await decideOvertime({ actor, meta }, params.id, await parseJson(req, decideOvertimeSchema)),
}));
