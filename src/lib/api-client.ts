"use client";

export type ApiErrorBody = { error: { code: string; message: string; details?: unknown } };

export class ApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message);
  }

  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {};
    if (Array.isArray(this.details)) {
      for (const d of this.details as { path?: string; message?: string }[]) {
        if (d.path && d.message && !out[d.path]) out[d.path] = d.message;
      }
    }
    return out;
  }
}

export const OFFLINE_MESSAGE = "You're offline. Nothing was saved. Check your connection and try again.";

/** JSON fetch for our API. Throws ApiError with the server's code and plain-language message. */
export async function api<T>(
  url: string,
  init: { method?: string; body?: unknown; signal?: AbortSignal } = {},
): Promise<T> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    throw new ApiError("OFFLINE", OFFLINE_MESSAGE, 0);
  }
  let res: Response;
  try {
    res = await fetch(url, {
      method: init.method ?? (init.body === undefined ? "GET" : "POST"),
      headers: init.body === undefined ? undefined : { "content-type": "application/json" },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      signal: init.signal,
      cache: "no-store",
      credentials: "same-origin",
    });
  } catch (err) {
    if ((err as Error).name === "AbortError") throw err;
    throw new ApiError("OFFLINE", OFFLINE_MESSAGE, 0);
  }
  const text = await res.text();
  const data = text ? JSON.parse(text) : {};
  if (!res.ok) {
    const e = (data as ApiErrorBody).error ?? { code: "INTERNAL", message: "Something went wrong. Please try again." };
    // Store device pages (D-41) authenticate by pairing cookie and have no sign-in to return to.
    if (e.code === "UNAUTHENTICATED" && typeof window !== "undefined" && !url.startsWith("/api/store/")) {
      // Outside React: a full navigation also drops any stale client state for the signed-out user.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.href = `/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`;
    }
    throw new ApiError(e.code, e.message, res.status, e.details);
  }
  return data as T;
}
