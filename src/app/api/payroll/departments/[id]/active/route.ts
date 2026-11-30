import { z } from "zod";
import { route, parseJson } from "@/server/http";
import { setDepartmentActive } from "@/server/services/pay-records";

const body = z.object({ active: z.boolean() });

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { active } = await parseJson(req, body);
  return { department: await setDepartmentActive({ actor, meta }, params.id, active) };
});
