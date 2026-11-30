import { route, parseJson } from "@/server/http";
import { addDeduction, deductionSchema } from "@/server/services/pay-deductions";

export const POST = route<{ userId: string }>(async (req, { actor, meta, params }) =>
  Response.json(
    { deduction: await addDeduction({ actor, meta }, params.userId, await parseJson(req, deductionSchema)) },
    { status: 201 },
  ),
);
