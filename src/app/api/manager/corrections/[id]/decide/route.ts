import { route, parseJson } from "@/server/http";
import { decideCorrection, decideCorrectionSchema } from "@/server/services/review";

export const POST = route<{ id: string }>(async (req, { actor, meta, params }) =>
  decideCorrection({ actor, meta }, params.id, await parseJson(req, decideCorrectionSchema)),
);
