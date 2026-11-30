import { route, parseJson } from "@/server/http";
import { correctionSchema, myCorrections, submitCorrection } from "@/server/services/review";

export const POST = route(async (req, { actor, meta }) =>
  Response.json(
    { request: await submitCorrection({ actor, meta }, await parseJson(req, correctionSchema)) },
    { status: 201 },
  ),
);

export const GET = route(async (_req, { actor, meta }) => ({ requests: await myCorrections({ actor, meta }) }));
