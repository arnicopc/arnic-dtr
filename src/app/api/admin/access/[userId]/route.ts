import { parseJson, route } from "@/server/http";
import { getUserAccess, grantAccess, grantSchema } from "@/server/services/access";

export const GET = route<{ userId: string }>(async (_req, { actor, meta, params }) =>
  getUserAccess({ actor, meta }, params.userId),
);

export const POST = route<{ userId: string }>(async (req, { actor, meta, params }) =>
  Response.json(await grantAccess({ actor, meta }, params.userId, await parseJson(req, grantSchema)), { status: 201 }),
);
