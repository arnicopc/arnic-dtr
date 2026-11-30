import { route, parseJson } from "@/server/http";
import { leaveCreditSchema, setLeaveCredit } from "@/server/services/leave";

export const POST = route(async (req, { actor, meta }) => ({
  credit: await setLeaveCredit({ actor, meta }, await parseJson(req, leaveCreditSchema)),
}));
