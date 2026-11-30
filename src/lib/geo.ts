export type GeoStatus = "inside" | "outside" | "unavailable";

export type Location = { lat: number; lng: number; accuracy?: number | null };

const EARTH_RADIUS_M = 6_371_000;

export function distanceMeters(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

export type GeofenceResult = {
  status: GeoStatus;
  distanceM: number | null;
  band: string;
};

export function evaluateGeofence(
  location: Location | null | undefined,
  workplace: { latitude: number; longitude: number; geofenceRadiusM: number },
): GeofenceResult {
  if (!location || !Number.isFinite(location.lat) || !Number.isFinite(location.lng)) {
    return { status: "unavailable", distanceM: null, band: "unknown" };
  }
  const distanceM = distanceMeters(location, {
    lat: workplace.latitude,
    lng: workplace.longitude,
  });
  const radius = workplace.geofenceRadiusM;
  const status: GeoStatus = distanceM <= radius ? "inside" : "outside";
  let band: string;
  if (distanceM <= radius) band = `<=${radius}m`;
  else if (distanceM <= 500) band = `${radius}-500m`;
  else band = ">500m";
  return { status, distanceM, band };
}
