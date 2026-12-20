import { z } from "zod";
import {
  coordinatesSchema,
  dayOfWeekSchema,
  positivePaiseSchema,
  slotTimeSchema,
  sportSlugSchema,
  uuidSchema,
} from "./common";

export const RESERVED_VENUE_SLUGS = [
  "admin",
  "api",
  "dashboard",
  "login",
  "v",
  "bookings",
  "support",
  "terms",
] as const;

const RESERVED_VENUE_SLUG_SET = new Set<string>(RESERVED_VENUE_SLUGS);

export function isReservedVenueSlug(slug: string): boolean {
  return RESERVED_VENUE_SLUG_SET.has(slug.trim().toLowerCase());
}

export const VENUE_SLUG_REGEX = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export const onboardingVenueSlugSchema = z
  .string()
  .trim()
  .toLowerCase()
  .min(2, "Venue slug must be at least 2 characters")
  .max(150, "Venue slug must be at most 150 characters")
  .regex(
    VENUE_SLUG_REGEX,
    "Venue slug must contain only lowercase letters, numbers, and hyphens",
  )
  .refine(
    (value) => !isReservedVenueSlug(value),
    "This slug is reserved and cannot be used for a venue",
  );

export const createVenueInputSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(2, "Venue name must be at least 2 characters")
      .max(150, "Venue name must be at most 150 characters"),
    slug: onboardingVenueSlugSchema.optional(),
    localityId: uuidSchema,
    address: z
      .string()
      .trim()
      .min(5, "Address must be at least 5 characters")
      .max(500, "Address must be at most 500 characters"),
    upiId: z
      .string()
      .trim()
      .min(3, "UPI ID must be at least 3 characters")
      .max(100, "UPI ID must be at most 100 characters")
      .regex(/^[a-zA-Z0-9._-]+@[a-zA-Z0-9]+$/, "UPI ID must look like name@bank")
      .optional(),
    bankAccountNumber: z.string().trim().min(6).max(50).optional(),
    bankIfsc: z
      .string()
      .trim()
      .regex(/^[A-Z]{4}0[A-Z0-9]{6}$/, "Invalid IFSC code format")
      .optional(),
    cancellationCutoffMinutes: z.number().int().min(0).max(1440).optional(),
  })
  .merge(coordinatesSchema);

export type CreateVenueInput = z.infer<typeof createVenueInputSchema>;

export const venueDtoSchema = z.object({
  id: z.string().uuid(),
  ownerId: z.string().uuid(),
  localityId: z.string().uuid(),
  name: z.string(),
  slug: z.string(),
  address: z.string(),
  lat: z.number().nullable(),
  lng: z.number().nullable(),
  upiId: z.string().nullable(),
  cancellationCutoffMinutes: z.number().int().nullable(),
  isActive: z.boolean(),
});

export type VenueDTO = z.infer<typeof venueDtoSchema>;

export const createCourtInputSchema = z.object({
  venueId: uuidSchema,
  name: z
    .string()
    .trim()
    .min(1, "Court name is required")
    .max(50, "Court name must be at most 50 characters"),
  sportSlug: sportSlugSchema,
  surfaceType: z
    .string()
    .trim()
    .min(2, "Surface type must be at least 2 characters")
    .max(50, "Surface type must be at most 50 characters"),
});

export type CreateCourtInput = z.infer<typeof createCourtInputSchema>;

export const courtDtoSchema = z.object({
  id: z.string().uuid(),
  venueId: z.string().uuid(),
  sportId: z.string().uuid(),
  sportSlug: z.string(),
  sportDisplayName: z.string(),
  name: z.string(),
  surfaceType: z.string(),
  isActive: z.boolean(),
});

export type CourtDTO = z.infer<typeof courtDtoSchema>;

function timeStrToMinutes(value: string): number {
  const [hoursStr, minutesStr] = value.split(":");
  return Number(hoursStr) * 60 + Number(minutesStr);
}

export const createPricingRuleInputSchema = z
  .object({
    courtId: uuidSchema,
    dayOfWeek: dayOfWeekSchema,
    startTime: slotTimeSchema,
    endTime: slotTimeSchema,
    pricePaise: positivePaiseSchema,
  })
  .refine(
    (value) => timeStrToMinutes(value.startTime) < timeStrToMinutes(value.endTime),
    {
      message: "startTime must be strictly earlier than endTime",
      path: ["endTime"],
    },
  );

export type CreatePricingRuleInput = z.infer<typeof createPricingRuleInputSchema>;

export const pricingRuleDtoSchema = z.object({
  id: z.string().uuid(),
  courtId: z.string().uuid(),
  dayOfWeek: dayOfWeekSchema,
  startTime: z.string(),
  endTime: z.string(),
  pricePaise: positivePaiseSchema,
});

export type PricingRuleDTO = z.infer<typeof pricingRuleDtoSchema>;
