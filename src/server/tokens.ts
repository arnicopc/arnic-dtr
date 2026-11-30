import { hmac, safeEqual } from "./crypto";

export type TokenKeys = { active: string; keys: Map<string, string> };

export type TokenTiming = { windowS: number; overlapS: number };

export type TokenCheck =
  | { ok: true; sessionId: string; window: number }
  | {
      ok: false;
      reason: "invalid" | "expired";
      sessionId?: string;
      window?: number;
    };

const VERSION = "v1";

export function windowAt(now: Date, windowS: number): number {
  return Math.floor(now.getTime() / 1000 / windowS);
}

function mac(secret: string, sessionId: string, window: number): Buffer {
  return hmac(secret, `qr|${VERSION}|${sessionId}|${window}`);
}

export function signToken(keys: TokenKeys, sessionId: string, now: Date, timing: TokenTiming) {
  const window = windowAt(now, timing.windowS);
  const secret = keys.keys.get(keys.active)!;
  const token = [
    VERSION,
    keys.active,
    Buffer.from(sessionId).toString("base64url"),
    String(window),
    mac(secret, sessionId, window).toString("base64url"),
  ].join(".");
  const windowEndsMs = (window + 1) * timing.windowS * 1000;
  const expiresIn = Math.max(1, Math.ceil((windowEndsMs - now.getTime()) / 1000));
  return { token, window, expiresIn };
}

export function verifyToken(keys: TokenKeys, token: string, now: Date, timing: TokenTiming): TokenCheck {
  const parts = token.split(".");
  if (parts.length !== 5 || parts[0] !== VERSION) return { ok: false, reason: "invalid" };
  const [, keyId, encodedSession, windowRaw, encodedMac] = parts;
  const secret = keys.keys.get(keyId);
  if (!secret || !/^\d+$/.test(windowRaw)) return { ok: false, reason: "invalid" };

  let sessionId: string;
  let given: Buffer;
  try {
    sessionId = Buffer.from(encodedSession, "base64url").toString("utf8");
    given = Buffer.from(encodedMac, "base64url");
  } catch {
    return { ok: false, reason: "invalid" };
  }
  const window = Number(windowRaw);
  if (!safeEqual(given, mac(secret, sessionId, window))) return { ok: false, reason: "invalid" };

  const current = windowAt(now, timing.windowS);
  if (window === current) return { ok: true, sessionId, window };
  if (window === current - 1) {
    const intoCurrentS = now.getTime() / 1000 - current * timing.windowS;
    if (intoCurrentS <= timing.overlapS) return { ok: true, sessionId, window };
  }
  return { ok: false, reason: "expired", sessionId, window };
}

export function scanUrl(appUrl: string, token: string): string {
  const url = new URL("/scan", appUrl);
  url.searchParams.set("t", token);
  return url.toString();
}
