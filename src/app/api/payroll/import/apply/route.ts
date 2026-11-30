import { route, parseJson } from "@/server/http";
import { applyImport, applyImportSchema } from "@/server/services/pay-import";

export const POST = route(async (req, { actor, meta }) =>
  applyImport({ actor, meta }, await parseJson(req, applyImportSchema)),
);
