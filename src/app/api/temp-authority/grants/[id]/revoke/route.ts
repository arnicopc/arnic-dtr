import { route, parseJson } from "@/server/http";
import { revokeGrant, revokeGrantSchema } from "@/server/services/temp-authority";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => ({
  grant: await revokeGrant({ actor, meta }, params.id, await parseJson(req, revokeGrantSchema)),
}));
