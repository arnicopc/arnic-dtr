import { route, parseJson } from "@/server/http";
import { resolveFlag, resolveFlagSchema } from "@/server/services/review";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) =>
  resolveFlag({ actor, meta }, params.id, await parseJson(req, resolveFlagSchema)),
);
