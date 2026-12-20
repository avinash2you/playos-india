import {
  boolean,
  customType,
  integer,
  jsonb,
  pgTable,
  timestamp,
  unique,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

/**
 * Custom Drizzle column types for PostGIS geometry values stored in SRID 4326.
 * Parameterized WKT/EWKT/GeoJSON strings are read/written via SQL helpers.
 */
export const geometryPoint4326 = customType<{
  data: string;
  driverData: string;
}>({
  dataType() {
    return "geometry(Point, 4326)";
  },
});

export const geometryPolygon4326 = customType<{
  data: string;
  driverData: string;
}>({
  dataType() {
    return "geometry(Polygon, 4326)";
  },
});

export const cities = pgTable("cities", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(),
  slug: varchar("slug", { length: 100 }).notNull().unique(),
  state: varchar("state", { length: 100 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const serviceableLocalities = pgTable(
  "serviceable_localities",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cityId: uuid("city_id")
      .notNull()
      .references(() => cities.id, { onDelete: "restrict" }),
    name: varchar("name", { length: 100 }).notNull(),
    slug: varchar("slug", { length: 100 }).notNull(),
    centerPoint: geometryPoint4326("center_point").notNull(),
    boundaryPolygon: geometryPolygon4326("boundary_polygon"),
    serviceRadiusMeters: integer("service_radius_meters").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => ({
    citySlugUnique: unique("serviceable_localities_city_id_slug_unique").on(
      table.cityId,
      table.slug,
    ),
  }),
);

export const sportsCatalog = pgTable("sports_catalog", {
  id: uuid("id").defaultRandom().primaryKey(),
  slug: varchar("slug", { length: 50 }).notNull().unique(),
  displayName: varchar("display_name", { length: 100 }).notNull(),
  sportAssetKey: varchar("sport_asset_key", { length: 50 }).notNull(),
  fallbackAssetKey: varchar("fallback_asset_key", { length: 50 }).notNull(),
  isActive: boolean("is_active").notNull().default(true),
});

export const platformConfigs = pgTable("platform_configs", {
  key: varchar("key", { length: 80 }).primaryKey(),
  valueJson: jsonb("value_json").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
