import { db } from "@/server/db";
import { assertCan } from "@/server/access";
import { route, parseJson } from "@/server/http";
import { newScheduleSchema, previewScheduleChange } from "@/server/services/pay-schedule";

export const POST = route(async (req, { actor }) => {
  await assertCan(db, actor.id, "payroll.configure");
  return previewScheduleChange(db, await parseJson(req, newScheduleSchema));
});
