import { route } from "@/server/http";
import { listCorrections } from "@/server/services/review";

const STATUSES = ["pending", "approved", "rejected", "withdrawn", "all"] as const;

export const GET = route(async (req, { actor, meta }) => {
  const status = new URL(req.url).searchParams.get("status") ?? "pending";
  const s = (STATUSES as readonly string[]).includes(status) ? (status as (typeof STATUSES)[number]) : "pending";
  return { requests: await listCorrections({ actor, meta }, s) };
});
