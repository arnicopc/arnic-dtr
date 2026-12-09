import { auth } from "@/server/auth/auth";
import { storeCookieHeader } from "@/server/devices";
import { parseJson, route } from "@/server/http";
import { pairStoreDevice, pairStoreDeviceSchema } from "@/server/services/store-devices";

/**
 * Sets up the browser making this request as the store device (D-41): sets the pairing cookie and signs the
 * manager out in this browser, so the store computer is left running only the store QR page.
 */
export const POST = route<{ id: string }>(async (req, { actor, meta, params }) => {
  const { token, geoStatus } = await pairStoreDevice(
    { actor, meta },
    params.id,
    await parseJson(req, pairStoreDeviceSchema),
  );
  const res = Response.json({ ok: true, geoStatus, next: "/store" });
  res.headers.append("set-cookie", storeCookieHeader(token));
  try {
    const signedOut = await auth.api.signOut({ headers: req.headers, asResponse: true });
    for (const cookie of signedOut.headers.getSetCookie()) res.headers.append("set-cookie", cookie);
  } catch {
    // The pairing stands even if sign-out fails; the store page ignores the manager's session.
  }
  return res;
});
