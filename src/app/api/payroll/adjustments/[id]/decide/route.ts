import { route, parseJson } from "@/server/http";
import { adjustmentDecisionSchema, decideAdjustment } from "@/server/services/pay-deductions";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => ({
  adjustment: await decideAdjustment({ actor, meta }, params.id, await parseJson(req, adjustmentDecisionSchema)),
}));
