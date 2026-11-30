import { route, parseJson } from "@/server/http";
import { getPayRecord, profileSchema, savePayProfile } from "@/server/services/pay-records";

export const GET = route<{ userId: string }>(async (_req, { actor, meta, params }) =>
  getPayRecord({ actor, meta }, params.userId),
);

export const PUT = route<{ userId: string }>(async (req, { actor, meta, params }) => ({
  profile: await savePayProfile({ actor, meta }, params.userId, await parseJson(req, profileSchema)),
}));
