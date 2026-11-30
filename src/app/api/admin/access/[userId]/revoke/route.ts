import { parseJson, route } from "@/server/http";
import { revokeAccess, revokeSchema } from "@/server/services/access";

export const POST = route<{ userId: string }>(async (req, { actor, meta, params }) => ({
  grant: await revokeAccess({ actor, meta }, params.userId, await parseJson(req, revokeSchema)),
}));
