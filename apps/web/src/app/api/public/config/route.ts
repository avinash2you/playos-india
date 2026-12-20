import { and, asc, eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import {
  cities,
  getDb,
  parseWktPoint,
  serviceableLocalities,
  sportsCatalog,
} from "@playos/db";

export const dynamic = "force-dynamic";

const PUBLIC_CONFIG_CACHE_HEADER = "public, s-maxage=60, stale-while-revalidate=300";

export async function GET() {
  const db = getDb();

  const [activeCities, activeLocalities, activeSports] = await Promise.all([
    db
      .select({
        id: cities.id,
        name: cities.name,
        slug: cities.slug,
        state: cities.state,
      })
      .from(cities)
      .where(eq(cities.isActive, true))
      .orderBy(asc(cities.name)),
    db
      .select({
        id: serviceableLocalities.id,
        cityId: serviceableLocalities.cityId,
        name: serviceableLocalities.name,
        slug: serviceableLocalities.slug,
        serviceRadiusMeters: serviceableLocalities.serviceRadiusMeters,
        centerPoint: serviceableLocalities.centerPoint,
      })
      .from(serviceableLocalities)
      .innerJoin(cities, eq(serviceableLocalities.cityId, cities.id))
      .where(
        and(
          eq(serviceableLocalities.isActive, true),
          eq(cities.isActive, true),
        ),
      )
      .orderBy(asc(serviceableLocalities.name)),
    db
      .select({
        id: sportsCatalog.id,
        slug: sportsCatalog.slug,
        displayName: sportsCatalog.displayName,
        sportAssetKey: sportsCatalog.sportAssetKey,
        fallbackAssetKey: sportsCatalog.fallbackAssetKey,
      })
      .from(sportsCatalog)
      .where(eq(sportsCatalog.isActive, true))
      .orderBy(asc(sportsCatalog.displayName)),
  ]);

  const localities = activeLocalities.map((row) => {
    const center = parseWktPoint(row.centerPoint);
    return {
      id: row.id,
      cityId: row.cityId,
      name: row.name,
      slug: row.slug,
      serviceRadiusMeters: row.serviceRadiusMeters,
      centerLat: center?.lat ?? null,
      centerLng: center?.lng ?? null,
    };
  });

  return NextResponse.json(
    {
      cities: activeCities,
      localities,
      sports: activeSports,
    },
    {
      status: 200,
      headers: {
        "Cache-Control": PUBLIC_CONFIG_CACHE_HEADER,
      },
    },
  );
}
