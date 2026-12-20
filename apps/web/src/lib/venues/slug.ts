import { isReservedVenueSlug } from "@playos/validators";

export class ReservedVenueSlugError extends Error {
  public readonly slug: string;

  constructor(slug: string) {
    super(`Slug "${slug}" is reserved and cannot be used for a venue.`);
    this.name = "ReservedVenueSlugError";
    this.slug = slug;
  }
}

/**
 * Converts a venue display name into a clean lowercase hyphenated slug.
 */
export function slugifyVenueName(name: string): string {
  const normalized = name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 140)
    .replace(/-+$/g, "");

  return normalized.length >= 2 ? normalized : "venue";
}

/**
 * Generates a unique, non-reserved venue slug from either an explicit desired slug
 * or the venue name, appending numeric suffixes (`-2`, `-3`, ...) on collision.
 */
export async function generateUniqueVenueSlug(options: {
  name: string;
  desiredSlug?: string;
  slugExists: (candidate: string) => Promise<boolean>;
}): Promise<string> {
  const baseSlug = options.desiredSlug
    ? slugifyVenueName(options.desiredSlug)
    : slugifyVenueName(options.name);

  if (isReservedVenueSlug(baseSlug)) {
    throw new ReservedVenueSlugError(baseSlug);
  }

  if (!(await options.slugExists(baseSlug))) {
    return baseSlug;
  }

  for (let suffix = 2; suffix <= 100; suffix += 1) {
    const candidate = `${baseSlug.slice(0, 144)}-${suffix}`;
    if (!isReservedVenueSlug(candidate) && !(await options.slugExists(candidate))) {
      return candidate;
    }
  }

  throw new Error(`Unable to allocate unique slug for base "${baseSlug}".`);
}
