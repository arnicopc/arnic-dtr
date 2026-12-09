import { NextResponse, type NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

/**
 * Optimistic redirect only: sends visitors with no session cookie to sign-in, keeping where they
 * were going (e.g. a scan link). Every page and API still authenticates and authorises itself.
 */
export function proxy(request: NextRequest) {
  if (getSessionCookie(request)) return NextResponse.next();
  const url = new URL("/sign-in", request.url);
  const next = request.nextUrl.pathname + request.nextUrl.search;
  if (next !== "/") url.searchParams.set("next", next);
  return NextResponse.redirect(url);
}

export const config = {
  // `store` is a store device's QR page (D-41): it authenticates by its pairing cookie, not a sign-in.
  matcher: [
    "/((?!api|_next|sign-in|two-factor|store(?:/|$)|dev/gallery|favicon.ico|.*\\.(?:png|svg|ico|webmanifest|txt)$).*)",
  ],
};
