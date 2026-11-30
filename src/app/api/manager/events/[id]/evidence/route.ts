import { route } from "@/server/http";
import { viewEvidence } from "@/server/services/review";

export const GET = route<{ id: string }>(async (_req, { actor, meta, params }) =>
  viewEvidence({ actor, meta }, params.id),
);
