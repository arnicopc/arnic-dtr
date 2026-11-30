import { route } from "@/server/http";
import { listOvertime } from "@/server/services/overtime";

export const GET = route(async (req, { actor, meta }) => {
  const status = new URL(req.url).searchParams.get("status");
  return listOvertime({ actor, meta }, { status: status === "decided" ? "decided" : "pending" });
});
