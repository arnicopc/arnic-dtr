import { route } from "@/server/http";
import { exportMyData } from "@/server/services/privacy";

export const GET = route(
  async (_req, { actor, meta }) => {
    const data = await exportMyData({ actor, meta });
    return new Response(JSON.stringify(data, null, 2), {
      headers: {
        "content-type": "application/json",
        "content-disposition": `attachment; filename="dtr-my-data-${new Date().toISOString().slice(0, 10)}.json"`,
      },
    });
  },
  { skipNotice: true },
);
