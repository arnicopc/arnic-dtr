import { parseJson, route } from "@/server/http";
import { setSuperuser, superuserSchema } from "@/server/services/access";

export const POST = route<{ userId: string }>(async (req, { actor, meta, params }) =>
  setSuperuser({ actor, meta }, params.userId, await parseJson(req, superuserSchema)),
);
