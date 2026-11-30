import { route, parseJson } from "@/server/http";
import { createUser, createUserSchema, listUsers } from "@/server/services/admin";

export const GET = route(async (req, { actor, meta }) => ({
  users: await listUsers({ actor, meta }, new URL(req.url).searchParams.get("q") ?? undefined),
}));

export const POST = route(async (req, { actor, meta }) =>
  Response.json({ user: await createUser({ actor, meta }, await parseJson(req, createUserSchema)) }, { status: 201 }),
);
