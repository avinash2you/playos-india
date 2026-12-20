import { and, eq } from "drizzle-orm";
import { cities, serviceableLocalities } from "./schema";
import type { AnyPlayosDb } from "./seed-prod-reference";

export interface LatLngPoint {
  lat: number;
  lng: number;
}

export interface ServiceableLocalityMatch {
  localityId: string;
  localityName: string;
  localitySlug: string;
  cityId: string;
  cityName: string;
  citySlug: string;
  distanceMeters: number;
}

const EARTH_RADIUS_METERS = 6_371_000;

function toRadians(deg: number): number {
  return (deg * Math.PI) / 180;
}

/**
 * Parses WKT/EWKT Point strings such as `SRID=4326;POINT(78.3489 17.4401)` or `POINT(78.3489 17.4401)`.
 */
export function parseWktPoint(wkt: string): LatLngPoint | null {
  const match = /POINT\s*\(\s*([-+]?\d+(?:\.\d+)?)\s+([-+]?\d+(?:\.\d+)?)\s*\)/i.exec(
    wkt,
  );
  if (!match) {
    return null;
  }
  const lng = Number(match[1]);
  const lat = Number(match[2]);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return null;
  }
  return { lat, lng };
}

/**
 * Parses a single-ring WKT/EWKT Polygon into `[lng, lat]` vertices for point-in-polygon checks.
 */
export function parseWktPolygon(wkt: string): Array<[number, number]> | null {
  const match = /POLYGON\s*\(\(\s*([^)]+)\s*\)\)/i.exec(wkt);
  if (!match?.[1]) {
    return null;
  }
  const coords: Array<[number, number]> = [];
  for (const pair of match[1].split(",")) {
    const parts = pair.trim().split(/\s+/);
    const lng = Number(parts[0]);
    const lat = Number(parts[1]);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
      return null;
    }
    coords.push([lng, lat]);
  }
  return coords.length >= 3 ? coords : null;
}

/**
 * Standard ray-casting point-in-polygon test in WGS84 `[lng, lat]` coordinates.
 */
export function isPointInPolygon(
  point: LatLngPoint,
  ring: ReadonlyArray<[number, number]>,
): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const current = ring[i];
    const prev = ring[j];
    if (!current || !prev) continue;
    const [xi, yi] = current;
    const [xj, yj] = prev;
    const intersects =
      yi > point.lat !== yj > point.lat &&
      point.lng < ((xj - xi) * (point.lat - yi)) / (yj - yi) + xi;
    if (intersects) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Great-circle Haversine distance in meters between two WGS84 points.
 */
export function haversineDistanceMeters(a: LatLngPoint, b: LatLngPoint): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);
  const h =
    sinDLat * sinDLat +
    Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_METERS * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * Dynamically resolves whether a coordinate falls within any active DB-configured
 * `serviceable_localities` row (either inside its `boundary_polygon` or within
 * `service_radius_meters` of `center_point`). Never uses hardcoded bounding boxes.
 */
export async function findServiceableLocalityForPoint(
  db: AnyPlayosDb,
  point: LatLngPoint,
): Promise<ServiceableLocalityMatch | null> {
  const rows = await db
    .select({
      localityId: serviceableLocalities.id,
      localityName: serviceableLocalities.name,
      localitySlug: serviceableLocalities.slug,
      cityId: cities.id,
      cityName: cities.name,
      citySlug: cities.slug,
      centerPoint: serviceableLocalities.centerPoint,
      boundaryPolygon: serviceableLocalities.boundaryPolygon,
      serviceRadiusMeters: serviceableLocalities.serviceRadiusMeters,
    })
    .from(serviceableLocalities)
    .innerJoin(cities, eq(serviceableLocalities.cityId, cities.id))
    .where(
      and(
        eq(serviceableLocalities.isActive, true),
        eq(cities.isActive, true),
      ),
    );

  let bestMatch: ServiceableLocalityMatch | null = null;

  for (const row of rows) {
    const center = parseWktPoint(row.centerPoint);
    if (!center) continue;

    const distanceMeters = haversineDistanceMeters(point, center);
    const polygonRing = row.boundaryPolygon
      ? parseWktPolygon(row.boundaryPolygon)
      : null;

    const insidePolygon = polygonRing ? isPointInPolygon(point, polygonRing) : false;
    const withinRadius = distanceMeters <= row.serviceRadiusMeters;

    if (!insidePolygon && !withinRadius) {
      continue;
    }

    if (!bestMatch || distanceMeters < bestMatch.distanceMeters) {
      bestMatch = {
        localityId: row.localityId,
        localityName: row.localityName,
        localitySlug: row.localitySlug,
        cityId: row.cityId,
        cityName: row.cityName,
        citySlug: row.citySlug,
        distanceMeters,
      };
    }
  }

  return bestMatch;
}
