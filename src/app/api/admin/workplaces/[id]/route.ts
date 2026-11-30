import { route, parseJson } from "@/server/http";
import { workplaceSchema, updateWorkplace } from "@/server/services/admin";
import { z } from "zod";

const body = workplaceSchema.partial().extend({ reason: z.string() });

export const PATCH = route<{ id: string }>(async (req, { actor, meta, params }) => ({
  workplace: await updateWorkplace({ actor, meta }, params.id, await parseJson(req, body)),
}));
