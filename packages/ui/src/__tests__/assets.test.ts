import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  APP_ASSETS,
  resolveAssetByKey,
  resolveFallbackAsset,
  resolveSportAsset,
} from "../assets";

const BANNED_STOCK_DOMAINS = [
  ["unsplash", "com"].join("."),
  ["pexels", "com"].join("."),
  ["pixabay", "com"].join("."),
  ["freepik", "com"].join("."),
  ["placeholder", "com"].join("."),
];

function collectAssetPaths(node: unknown): string[] {
  if (typeof node === "string") {
    return [node];
  }
  if (node && typeof node === "object") {
    return Object.values(node).flatMap((child) => collectAssetPaths(child));
  }
  return [];
}

function collectSourceFiles(dirPath: string): string[] {
  if (!existsSync(dirPath)) {
    return [];
  }
  const files: string[] = [];
  for (const entry of readdirSync(dirPath, { withFileTypes: true })) {
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === ".next" || entry.name === "dist") {
        continue;
      }
      files.push(...collectSourceFiles(fullPath));
    } else if (/\.(ts|tsx|js|jsx|mjs|cjs|css)$/.test(entry.name)) {
      files.push(fullPath);
    }
  }
  return files;
}

export function findBannedStockUrls(source: string): string[] {
  const lower = source.toLowerCase();
  return BANNED_STOCK_DOMAINS.filter((domain) => lower.includes(domain));
}

describe("APP_ASSETS local asset integrity & zero-external-URL guard", () => {
  const repoRoot = path.resolve(__dirname, "../../../..");
  const publicDir = path.join(repoRoot, "apps/web/public");

  it("ensures every registered asset in APP_ASSETS exists on disk under apps/web/public/", () => {
    const assetPaths = collectAssetPaths(APP_ASSETS);
    expect(assetPaths.length).toBe(10);

    for (const relPath of assetPaths) {
      expect(relPath.startsWith("/images/")).toBe(true);
      const diskPath = path.join(publicDir, relPath);
      expect(existsSync(diskPath), `Missing asset on disk: ${diskPath}`).toBe(true);
      const stats = statSync(diskPath);
      expect(stats.size, `Empty asset file: ${diskPath}`).toBeGreaterThan(0);
    }
  });

  it("resolves known DB asset keys and safely falls back for unknown future DB sports", () => {
    expect(resolveFallbackAsset("badminton")).toBe(APP_ASSETS.fallbacks.badminton);
    expect(resolveFallbackAsset("pickleball")).toBe(APP_ASSETS.fallbacks.pickleball);
    expect(resolveFallbackAsset("box_cricket")).toBe(APP_ASSETS.fallbacks.box_cricket);
    expect(resolveFallbackAsset("padel_unknown_future")).toBe(
      APP_ASSETS.hero.mainSportsHero,
    );

    expect(resolveSportAsset("badminton")).toBe(APP_ASSETS.sports.badminton);
    expect(resolveAssetByKey("box_cricket", "sport")).toBe(
      APP_ASSETS.sports.box_cricket,
    );
    expect(resolveAssetByKey("unknown", "fallback")).toBe(
      APP_ASSETS.hero.mainSportsHero,
    );
  });

  it("bans external stock image domains across apps/web and packages/ui source code", () => {
    const rootsToScan = [
      path.join(repoRoot, "apps/web/src"),
      path.join(repoRoot, "packages/ui/src"),
    ];

    const violations: Array<{ file: string; domains: string[] }> = [];
    for (const scanRoot of rootsToScan) {
      for (const filePath of collectSourceFiles(scanRoot)) {
        const content = readFileSync(filePath, "utf8");
        const matched = findBannedStockUrls(content);
        if (matched.length > 0) {
          violations.push({
            file: path.relative(repoRoot, filePath),
            domains: matched,
          });
        }
      }
    }

    expect(violations).toEqual([]);
  });

  it("detects external stock URLs when introduced into source code", () => {
    const sampleComponent = `const img = "https://images.${["unsplash", "com"].join(".")}/photo-123";`;
    expect(findBannedStockUrls(sampleComponent)).toEqual([
      ["unsplash", "com"].join("."),
    ]);
  });
});
