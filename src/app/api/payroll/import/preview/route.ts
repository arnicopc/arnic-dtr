import { route, parseJson } from "@/server/http";
import { importSchema, previewImport } from "@/server/services/pay-import";

export const POST = route(async (req, { actor, meta }) =>
  previewImport({ actor, meta }, await parseJson(req, importSchema)),
);
