import { route, parseJson } from "@/server/http";
import { scanSchema, scanToken } from "@/server/services/attendance";

export const POST = route(async (req, { actor, meta }) => scanToken({ actor, meta }, await parseJson(req, scanSchema)));
