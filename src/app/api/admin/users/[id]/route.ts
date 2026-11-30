import { route, parseJson } from "@/server/http";
import { updateUser, updateUserSchema } from "@/server/services/admin";

export const PATCH = route<{ id: string }>(async (req, { actor, meta, params }) => ({
  user: await updateUser({ actor, meta }, params.id, await parseJson(req, updateUserSchema)),
}));
