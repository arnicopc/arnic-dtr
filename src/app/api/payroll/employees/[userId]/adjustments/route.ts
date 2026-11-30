import { route, parseJson } from "@/server/http";
import { addAdjustment, adjustmentSchema } from "@/server/services/pay-deductions";

export const POST = route<{ userId: string }>(async (req, { actor, meta, params }) =>
  Response.json(
    { adjustment: await addAdjustment({ actor, meta }, params.userId, await parseJson(req, adjustmentSchema)) },
    { status: 201 },
  ),
);
