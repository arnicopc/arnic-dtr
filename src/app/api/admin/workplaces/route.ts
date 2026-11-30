import { route, parseJson } from "@/server/http";
import { assertCan } from "@/server/access";
import { db } from "@/server/db";
import { createWorkplace, listWorkplaces, workplaceSchema } from "@/server/services/admin";

export const GET = route(async (_req, { actor }) => {
  await assertCan(db, actor.id, "workplaces.manage");
  return { workplaces: await listWorkplaces() };
});

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { workplace: await createWorkplace({ actor, meta }, await parseJson(req, workplaceSchema)) },
    { status: 201 },
  ),
);
