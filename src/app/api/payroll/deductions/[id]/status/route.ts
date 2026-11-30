import { route, parseJson } from "@/server/http";
import { deductionStatusSchema, setDeductionStatus } from "@/server/services/pay-deductions";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => ({
  deduction: await setDeductionStatus({ actor, meta }, params.id, await parseJson(req, deductionStatusSchema)),
}));
