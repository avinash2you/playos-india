# PlayOS India — Visual Asset Manifest (`docs/ASSET_MANIFEST.md`)

## 1. Strict Zero-External-URLs Policy

Hotlinking external image sources (Unsplash, Pexels, Pixabay, Freepik, or remote placeholder domains) is strictly prohibited.
- Every hero graphic, sport cover, venue fallback, empty-state illustration, and OpenGraph card MUST be generated locally using Antigravity's native image generation tool.
- Stored under `apps/web/public/images/` in optimized **WebP** format (**PNG** for OpenGraph banner).
- Registered in `packages/ui/src/assets.ts` (`APP_ASSETS`). Hardcoded image path strings in components or pages are forbidden.
- CI build guard (`packages/ui/src/__tests__/assets.test.ts`) fails the build if any registered asset is missing on disk or any external stock domain appears in source code.

## 2. Required Phase 1 Local Image Catalog (10 Assets)

| File Path | Usage | Format & Dimensions | Visual Art Direction |
| :--- | :--- | :--- | :--- |
| `apps/web/public/images/hero/hyderabad-sports-hero.webp` | Web portal landing hero | WebP / 1920x1080 (16:9) | Cinematic evening wide shot of upscale indoor sports facility; polished wooden badminton courts left, floodlit turf cricket arena visible through glass partitions; dark slate structural elements, electric emerald LED accents, crisp reflections, no humans |
| `apps/web/public/images/sports/badminton.webp` | Sport category selector | WebP / 800x600 (4:3) | High-definition indoor synthetic green badminton court from baseline, pristine white net, feather shuttlecock on court lines, clean 5000K stadium lighting |
| `apps/web/public/images/sports/pickleball.webp` | Sport category selector | WebP / 800x600 (4:3) | Modern outdoor two-tone blue pickleball court, crisp white lines, two graphite paddles and neon-yellow perforated ball in foreground, bright morning sunlight |
| `apps/web/public/images/sports/box-cricket.webp` | Sport category selector | WebP / 800x600 (4:3) | Enclosed artificial turf box cricket arena at night, lush monofilament grass, black perimeter netting, industrial floodlights casting crisp pitch shadows |
| `apps/web/public/images/fallbacks/venue-badminton-default.webp` | Default badminton venue card | WebP / 1200x800 (3:2) | Multi-court indoor badminton arena, teak wood sprung flooring, dark matte blue wall backdrops, modern scoreboards suspended from steel trusses |
| `apps/web/public/images/fallbacks/venue-pickleball-default.webp` | Default pickleball venue card | WebP / 1200x800 (3:2) | Dedicated pickleball arena with four competition courts divided by low dark green fences, acrylic surfacing, shaded player benches |
| `apps/web/public/images/fallbacks/venue-cricket-default.webp` | Default box cricket venue card | WebP / 1200x800 (3:2) | Full-length box cricket turf facility with dual-tone green pitch strip, white crease markings, high ceiling netting, floodlit night setting |
| `apps/web/public/images/empty-states/no-bookings.webp` | Empty schedule UI state | WebP / 600x600 (1:1) | Minimalist modern vector-style 3D illustration: clean sports whistle, stylized calendar card with zero checkmarks, court line motifs, dark slate background with muted emerald accents |
| `apps/web/public/images/empty-states/slot-confirmed-badge.webp` | Booking confirmation receipt | WebP / 600x600 (1:1) | Graphic badge showing electric emerald verification shield, stylized court icon in center, dynamic corner ticks indicating confirmed entry pass |
| `apps/web/public/images/og/whatsapp-venue-share.png` | WhatsApp & social link unfurls | PNG / 1200x630 (1.91:1) | High-contrast OpenGraph card: dark graphite textured background, electric emerald geometric accents, stylized sports field vectors, bold typography `'Direct Court Booking — Zero Platform Fees'` |

## 3. TypeScript Asset Registry Contract (`packages/ui/src/assets.ts`)

```ts
export const APP_ASSETS = {
  hero: {
    mainSportsHero: '/images/hero/hyderabad-sports-hero.webp',
  },
  sports: {
    badminton: '/images/sports/badminton.webp',
    pickleball: '/images/sports/pickleball.webp',
    box_cricket: '/images/sports/box-cricket.webp',
  },
  fallbacks: {
    badminton: '/images/fallbacks/venue-badminton-default.webp',
    pickleball: '/images/fallbacks/venue-pickleball-default.webp',
    box_cricket: '/images/fallbacks/venue-cricket-default.webp',
  },
  emptyStates: {
    noBookings: '/images/empty-states/no-bookings.webp',
    confirmedBadge: '/images/empty-states/slot-confirmed-badge.webp',
  },
  og: {
    whatsappVenueShare: '/images/og/whatsapp-venue-share.png',
  },
} as const;

export type AssetFallbackKey = keyof typeof APP_ASSETS.fallbacks;

export function resolveFallbackAsset(assetKey: string): string {
  if (assetKey in APP_ASSETS.fallbacks) {
    return APP_ASSETS.fallbacks[assetKey as AssetFallbackKey];
  }
  return APP_ASSETS.hero.mainSportsHero;
}
```
