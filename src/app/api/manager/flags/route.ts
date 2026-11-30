import { route } from "@/server/http";
import { listFlags } from "@/server/services/review";

export const GET = route(async (req, { actor, meta }) =>
  listFlags({ actor, meta }, Object.fromEntries(new URL(req.url).searchParams)),
);
