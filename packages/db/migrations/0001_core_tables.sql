-- PlayOS India Core Schema & PostGIS Migration (0001_core_tables.sql)
-- Enables PostGIS, creates DB-driven reference/config tables, operational venue/court/pricing tables,
-- bookings with mathematical partial unique anti-double-booking index, and venue_regulars.

CREATE EXTENSION IF NOT EXISTS postgis;

CREATE TABLE IF NOT EXISTS cities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(100) NOT NULL UNIQUE,
  state VARCHAR(100) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS serviceable_localities (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  city_id UUID NOT NULL REFERENCES cities(id) ON DELETE RESTRICT,
  name VARCHAR(100) NOT NULL,
  slug VARCHAR(100) NOT NULL,
  center_point GEOMETRY(Point, 4326) NOT NULL,
  boundary_polygon GEOMETRY(Polygon, 4326),
  service_radius_meters INTEGER NOT NULL CHECK (service_radius_meters > 0),
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT serviceable_localities_city_id_slug_unique UNIQUE (city_id, slug)
);

CREATE TABLE IF NOT EXISTS sports_catalog (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  slug VARCHAR(50) NOT NULL UNIQUE,
  display_name VARCHAR(100) NOT NULL,
  sport_asset_key VARCHAR(50) NOT NULL,
  fallback_asset_key VARCHAR(50) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE IF NOT EXISTS platform_configs (
  key VARCHAR(80) PRIMARY KEY,
  value_json JSONB NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  phone VARCHAR(15) NOT NULL UNIQUE,
  full_name VARCHAR(100),
  role VARCHAR(20) NOT NULL DEFAULT 'player' CHECK (role IN ('player', 'venue_owner', 'venue_staff', 'admin')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS venues (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  owner_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  locality_id UUID NOT NULL REFERENCES serviceable_localities(id) ON DELETE RESTRICT,
  name VARCHAR(150) NOT NULL,
  slug VARCHAR(150) NOT NULL UNIQUE,
  address TEXT NOT NULL,
  location GEOMETRY(Point, 4326) NOT NULL,
  upi_id VARCHAR(100),
  bank_account_number VARCHAR(50),
  bank_ifsc VARCHAR(20),
  cancellation_cutoff_minutes INTEGER,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS venues_location_gist_idx
ON venues USING GIST (location);

CREATE TABLE IF NOT EXISTS courts (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  sport_id UUID NOT NULL REFERENCES sports_catalog(id) ON DELETE RESTRICT,
  name VARCHAR(50) NOT NULL,
  surface_type VARCHAR(50) NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS pricing_rules (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  court_id UUID NOT NULL REFERENCES courts(id) ON DELETE CASCADE,
  day_of_week SMALLINT NOT NULL CHECK (day_of_week >= 0 AND day_of_week <= 6),
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  price_paise INTEGER NOT NULL CHECK (price_paise > 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bookings (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_reference VARCHAR(20) NOT NULL UNIQUE,
  court_id UUID NOT NULL REFERENCES courts(id) ON DELETE RESTRICT,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  slot_date DATE NOT NULL,
  start_time TIME NOT NULL,
  end_time TIME NOT NULL,
  base_price_paise INTEGER NOT NULL CHECK (base_price_paise >= 0),
  platform_fee_paise INTEGER NOT NULL DEFAULT 0 CHECK (platform_fee_paise >= 0),
  total_price_paise INTEGER NOT NULL CHECK (total_price_paise >= 0),
  status VARCHAR(20) NOT NULL CHECK (status IN ('pending_payment', 'confirmed', 'checked_in', 'cancelled', 'expired')),
  booking_source VARCHAR(20) NOT NULL CHECK (booking_source IN ('direct_link', 'walk_in', 'marketplace')),
  razorpay_order_id VARCHAR(100),
  razorpay_payment_id VARCHAR(100),
  check_in_pin VARCHAR(6),
  qr_code_secret VARCHAR(64),
  checked_in_at TIMESTAMPTZ,
  expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS unique_active_court_slot
ON bookings (court_id, slot_date, start_time)
WHERE status NOT IN ('cancelled', 'expired');

CREATE TABLE IF NOT EXISTS venue_regulars (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  venue_id UUID NOT NULL REFERENCES venues(id) ON DELETE CASCADE,
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  first_source VARCHAR(20) NOT NULL CHECK (first_source IN ('direct_link', 'walk_in')),
  is_direct_regular BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT venue_regulars_venue_id_user_id_unique UNIQUE (venue_id, user_id)
);
