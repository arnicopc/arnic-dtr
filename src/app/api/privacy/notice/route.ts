import { route } from "@/server/http";
import { currentNotice } from "@/server/services/admin";

export const GET = route(async () => ({ notice: await currentNotice() }), { skipNotice: true });
