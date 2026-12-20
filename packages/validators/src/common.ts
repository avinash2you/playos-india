import { z } from "zod";

/**
 * ITU E.164 Indian mobile format: +91 followed by 10 digits starting with 6-9.
 */
export const INDIAN_PHONE_REGEX = /^\+91[6-9]\d{9}$/;

export const indianPhoneSchema = z
  .string()
  .trim()
  .regex(
    INDIAN_PHONE_REGEX,
    "Phone must be a valid Indian E.164 mobile number (+91XXXXXXXXXX)",
  );

/**
 * Strict integer paise validators (100 paise = ₹1.00).
 * Rejects floating-point currency values, NaN, Infinity, and unsafe integers.
 */
export const nonNegativePaiseSchema = z
  .number({
    required_error: "Amount in paise is required",
    invalid_type_error: "Amount in paise must be an integer",
  })
  .int("Amount in paise must be an integer (no floating-point currency)")
  .nonnegative("Amount in paise cannot be negative")
  .safe("Amount in paise exceeds safe integer bounds");

export const positivePaiseSchema = z
  .number({
    required_error: "Amount in paise is required",
    invalid_type_error: "Amount in paise must be an integer",
  })
  .int("Amount in paise must be an integer (no floating-point currency)")
  .positive("Amount in paise must be greater than zero")
  .safe("Amount in paise exceeds safe integer bounds");

/**
 * IST calendar date in YYYY-MM-DD format with strict calendar validity check.
 */
export const IST_DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

export function isValidCalendarDate(value: string): boolean {
  if (!IST_DATE_REGEX.test(value)) {
    return false;
  }
  const [yearStr, monthStr, dayStr] = value.split("-");
  const year = Number(yearStr);
  const month = Number(monthStr);
  const day = Number(dayStr);
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return false;
  }
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

export const istDateSchema = z
  .string()
  .trim()
  .regex(IST_DATE_REGEX, "Date must be in YYYY-MM-DD format")
  .refine(isValidCalendarDate, "Date must be a valid calendar date");

/**
 * 24-hour slot time in HH:mm format (00:00 - 23:59).
 */
export const SLOT_TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d$/;

export const slotTimeSchema = z
  .string()
  .trim()
  .regex(SLOT_TIME_REGEX, "Time must be in 24-hour HH:mm format");

/**
 * Clean URL/catalog slug validator. Allows lowercase letters, digits, hyphens,
 * and underscores (e.g., `box_cricket`, `gachibowli-smash-arena`) without
 * hardcoding any city, locality, or sport values.
 */
export const SLUG_REGEX = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

export const slugSchema = z
  .string()
  .trim()
  .min(2, "Slug must be at least 2 characters")
  .max(100, "Slug must be at most 100 characters")
  .regex(
    SLUG_REGEX,
    "Slug must contain only lowercase letters, numbers, hyphens, or underscores",
  );

export const citySlugSchema = slugSchema;
export const localitySlugSchema = slugSchema;
export const sportSlugSchema = slugSchema;
export const venueSlugSchema = slugSchema;

export const uuidSchema = z.string().trim().uuid("Must be a valid UUID");

/**
 * Day of week (0 = Sunday .. 6 = Saturday) for DB pricing rules.
 */
export const dayOfWeekSchema = z.number().int().min(0).max(6);

/**
 * Basis points (0 .. 10000, where 800 = 8.00%).
 */
export const basisPointsSchema = z.number().int().min(0).max(10000);

/**
 * 6-digit numeric OTP or offline check-in PIN.
 */
export const sixDigitCodeSchema = z
  .string()
  .trim()
  .regex(/^\d{6}$/, "Code must be exactly 6 digits");

/**
 * Geographic WGS84 coordinates (validated against DB PostGIS polygons at runtime).
 */
export const coordinatesSchema = z.object({
  lat: z.number().finite().min(-90).max(90),
  lng: z.number().finite().min(-180).max(180),
});
