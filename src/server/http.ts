import "server-only";
import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { errorResponse, fail } from "./errors";
import { requireActor, type Actor, type ActorOptions } from "./auth/actor";
import { DEVICE_COOKIE, deviceCookieHeader, isDeviceToken, STORE_COOKIE } from "./devices";
import { authenticateStore, type StoreAuth } from "./store-auth";
import { randomToken } from "./crypto";

export type RequestMeta = {
  requestId: string;
  ip: string | null;
  userAgent: string | null;
  deviceToken: string | null;
};

function clientIp(headers: Headers): string | null {
  const forwarded = headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || headers.get("x-real-ip") || null;
  if (!ip) return null;
  return /^[0-9a-fA-F:.]+$/.test(ip) ? ip : null;
}

export function readCookie(headers: Headers, name: string): string | null {
  const raw = headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [k, ...rest] = part.trim().split("=");
    if (k === name) return decodeURIComponent(rest.join("="));
  }
  return null;
}

export function requestMeta(req: Request): RequestMeta & { newDeviceToken: string | null } {
  const existing = readCookie(req.headers, DEVICE_COOKIE);
  const newDeviceToken = isDeviceToken(existing) ? null : randomToken();
  return {
    requestId: req.headers.get("x-request-id") ?? randomUUID(),
    ip: clientIp(req.headers),
    userAgent: req.headers.get("user-agent")?.slice(0, 400) ?? null,
    deviceToken: isDeviceToken(existing) ? existing : newDeviceToken,
    newDeviceToken,
  };
}

function withDeviceCookie(res: Response, token: string | null): Response {
  if (!token) return res;
  res.headers.append("set-cookie", deviceCookieHeader(token));
  return res;
}

export async function parseJson<T extends z.ZodType>(req: Request, schema: T): Promise<z.infer<T>> {
  let body: unknown;
  try {
    body = req.headers.get("content-length") === "0" ? {} : await req.json();
  } catch {
    fail("VALIDATION", "The request body must be valid JSON.");
  }
  return schema.parse(body ?? {});
}

export type HandlerContext<P> = { actor: Actor; meta: RequestMeta; params: P };

type RouteParams<P> = { params: Promise<P> };

/** Wraps a route handler: authenticates, applies gates, maps errors, and keeps the device cookie. */
export function route<P = Record<string, never>>(
  handler: (req: Request, ctx: HandlerContext<P>) => Promise<Response | unknown>,
  opts: ActorOptions = {},
) {
  return async (req: Request, routeCtx: RouteParams<P>): Promise<Response> => {
    const meta = requestMeta(req);
    try {
      const actor = await requireActor(req.headers, opts);
      const params = (await routeCtx?.params) ?? ({} as P);
      const result = await handler(req, { actor, meta, params });
      const res = result instanceof Response ? result : Response.json(result ?? { ok: true });
      res.headers.set("cache-control", "no-store");
      return withDeviceCookie(res, meta.newDeviceToken);
    } catch (err) {
      return withDeviceCookie(errorResponse(err), meta.newDeviceToken);
    }
  };
}

export type StoreHandlerContext = { actor: Actor; meta: RequestMeta; store: StoreAuth };

/**
 * Wraps a route used only by a store device's paired browser (D-41). It authenticates by the pairing
 * cookie, not a sign-in, and never sets the employee device cookie.
 */
export function storeRoute(handler: (req: Request, ctx: StoreHandlerContext) => Promise<Response | unknown>) {
  return async (req: Request): Promise<Response> => {
    const meta = requestMeta(req);
    try {
      const store = await authenticateStore(readCookie(req.headers, STORE_COOKIE));
      if (!store) fail("UNAUTHENTICATED", "This computer isn't set up as a store device.");
      const result = await handler(req, { actor: store.actor, meta: { ...meta, deviceToken: null }, store });
      const res = result instanceof Response ? result : Response.json(result ?? { ok: true });
      res.headers.set("cache-control", "no-store");
      return res;
    } catch (err) {
      return errorResponse(err);
    }
  };
}
