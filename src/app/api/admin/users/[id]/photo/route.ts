import { route } from "@/server/http";
import { fail } from "@/server/errors";
import { setUserPhoto } from "@/server/services/admin";

export const PUT = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const form = await req.formData();
  const file = form.get("photo");
  if (!(file instanceof File)) fail("VALIDATION", "Choose a photo to upload.");
  await setUserPhoto({ actor, meta }, params.id, { type: file.type, bytes: Buffer.from(await file.arrayBuffer()) });
  return { ok: true };
});
