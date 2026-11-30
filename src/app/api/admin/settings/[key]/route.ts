import { route, parseJson } from "@/server/http";
import { z } from "zod";
import { db } from "@/server/db";
import { assertCan } from "@/server/access";
import { fail } from "@/server/errors";
import { isPayrollSetting, updateSetting } from "@/server/settings";

const body = z.object({ value: z.unknown(), reason: z.string() });

export const PUT = route<{ key: string }>(async (req, { actor, params }) => {
  await assertCan(db, actor.id, "settings.manage");
  if (isPayrollSetting(params.key)) fail("FORBIDDEN", "This setting affects pay. Change it under Payroll settings.");
  const { value, reason } = await parseJson(req, body);
  await updateSetting(db, { id: actor.id, role: actor.role }, params.key, value, reason);
  return { ok: true };
});
