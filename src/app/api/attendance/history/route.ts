import { route } from "@/server/http";
import { employeeHistory } from "@/server/services/views";

export const GET = route(async (req, { actor, meta }) => {
  const sp = new URL(req.url).searchParams;
  const to = sp.get("to") ? new Date(sp.get("to")!) : new Date();
  const from = sp.get("from") ? new Date(sp.get("from")!) : new Date(to.getTime() - 31 * 86400 * 1000);
  return employeeHistory({ actor, meta }, { from, to });
});
