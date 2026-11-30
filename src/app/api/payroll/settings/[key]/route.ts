import { z } from "zod";
import { route, parseJson } from "@/server/http";
import { updatePayrollSetting } from "@/server/services/pay-tables";

const body = z.object({ value: z.unknown(), reason: z.string() });

export const PUT = route<{ key: string }>(async (req, { actor, meta, params }) => {
  const { value, reason } = await parseJson(req, body);
  await updatePayrollSetting({ actor, meta }, params.key, value, reason);
  return { ok: true };
});
