import { route } from "@/server/http";
import { withdrawCorrection } from "@/server/services/review";

export const POST = route<{ id: string }>(async (_req, { actor, meta, params }) => ({
  request: await withdrawCorrection({ actor, meta }, params.id),
}));
