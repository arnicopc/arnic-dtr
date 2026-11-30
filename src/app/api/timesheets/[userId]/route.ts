import { route } from "@/server/http";
import { employeeTimesheet } from "@/server/services/timesheets";

export const GET = route<{ userId: string }>(async (req, { actor, meta, params }) => {
  const sp = new URL(req.url).searchParams;
  return employeeTimesheet({ actor, meta }, params.userId, { from: sp.get("from") ?? "", to: sp.get("to") ?? "" });
});
