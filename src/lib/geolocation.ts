"use client";

export type LocationResult =
  | { status: "ok"; location: { lat: number; lng: number; accuracy: number } }
  | { status: "denied" | "unavailable" | "unsupported" };

/** Asks for the device position once. Never blocks attendance: failures resolve to a status. */
export function requestLocation(timeoutMs = 8000): Promise<LocationResult> {
  if (typeof navigator === "undefined" || !navigator.geolocation) return Promise.resolve({ status: "unsupported" });
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) =>
        resolve({
          status: "ok",
          location: {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: Math.round(pos.coords.accuracy),
          },
        }),
      (err) => resolve({ status: err.code === err.PERMISSION_DENIED ? "denied" : "unavailable" }),
      { enableHighAccuracy: true, timeout: timeoutMs, maximumAge: 30_000 },
    );
  });
}
