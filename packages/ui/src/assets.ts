export const APP_ASSETS = {
  hero: {
    mainSportsHero: "/images/hero/hyderabad-sports-hero.webp",
  },
  sports: {
    badminton: "/images/sports/badminton.webp",
    pickleball: "/images/sports/pickleball.webp",
    box_cricket: "/images/sports/box-cricket.webp",
  },
  fallbacks: {
    badminton: "/images/fallbacks/venue-badminton-default.webp",
    pickleball: "/images/fallbacks/venue-pickleball-default.webp",
    box_cricket: "/images/fallbacks/venue-cricket-default.webp",
  },
  emptyStates: {
    noBookings: "/images/empty-states/no-bookings.webp",
    confirmedBadge: "/images/empty-states/slot-confirmed-badge.webp",
  },
  og: {
    whatsappVenueShare: "/images/og/whatsapp-venue-share.png",
  },
} as const;

export type AssetFallbackKey = keyof typeof APP_ASSETS.fallbacks;
export type AssetSportKey = keyof typeof APP_ASSETS.sports;

/**
 * Resolves a DB `sports_catalog.fallback_asset_key` to a local venue fallback
 * visual, safely defaulting to `APP_ASSETS.hero.mainSportsHero` for new DB sports.
 */
export function resolveFallbackAsset(assetKey: string): string {
  if (Object.prototype.hasOwnProperty.call(APP_ASSETS.fallbacks, assetKey)) {
    return APP_ASSETS.fallbacks[assetKey as AssetFallbackKey];
  }
  return APP_ASSETS.hero.mainSportsHero;
}

/**
 * Resolves a DB `sports_catalog.sport_asset_key` to a local sport cover visual,
 * safely falling back to `APP_ASSETS.hero.mainSportsHero` for new DB sports.
 */
export function resolveSportAsset(assetKey: string): string {
  if (Object.prototype.hasOwnProperty.call(APP_ASSETS.sports, assetKey)) {
    return APP_ASSETS.sports[assetKey as AssetSportKey];
  }
  return APP_ASSETS.hero.mainSportsHero;
}

/**
 * Canonical asset key resolver supporting both `fallbacks` and `sports` keys
 * stored in PostgreSQL `sports_catalog` rows without hardcoding sport lists in UI.
 */
export function resolveAssetByKey(
  assetKey: string,
  variant: "fallback" | "sport" = "fallback",
): string {
  return variant === "sport"
    ? resolveSportAsset(assetKey)
    : resolveFallbackAsset(assetKey);
}
