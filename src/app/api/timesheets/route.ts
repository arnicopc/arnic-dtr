import { route } from "@/server/http";
import { teamTimesheets } from "@/server/services/timesheets";

export const GET = route(async (req, { actor, meta }) => {
  const sp = new URL(req.url).searchParams;
  return teamTimesheets(
    { actor, meta },
    { from: sp.get("from") ?? "", to: sp.get("to") ?? "", workplaceId: sp.get("workplaceId") },
  );
});
