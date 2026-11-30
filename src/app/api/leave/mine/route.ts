import { route } from "@/server/http";
import { myLeave } from "@/server/services/leave";

export const GET = route(async (req, { actor, meta }) => {
  const year = Number(new URL(req.url).searchParams.get("year")) || new Date().getUTCFullYear();
  return myLeave({ actor, meta }, year);
});
