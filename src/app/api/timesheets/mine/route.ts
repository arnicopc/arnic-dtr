import { route } from "@/server/http";
import { myTimesheet } from "@/server/services/timesheets";

export const GET = route(async (req, { actor, meta }) => {
  const sp = new URL(req.url).searchParams;
  const from = sp.get("from");
  const to = sp.get("to");
  return myTimesheet({ actor, meta }, from && to ? { from, to } : undefined);
});
