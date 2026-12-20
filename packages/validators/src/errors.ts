import { z } from "zod";

export const API_ERROR_CODES = [
  "VALIDATION_ERROR",
  "UNAUTHORIZED",
  "FORBIDDEN",
  "NOT_FOUND",
  "CONFLICT",
  "SLOT_ALREADY_LOCKED",
  "INVALID_DATE",
  "INVALID_SIGNATURE",
  "OVERLAPPING_PRICING_RULE",
  "CANCELLATION_WINDOW_CLOSED",
  "TOO_MANY_REQUESTS",
  "INTERNAL_ERROR",
] as const;

export const apiErrorCodeSchema = z.enum(API_ERROR_CODES);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorDetailSchema = z.object({
  code: z.string().trim().min(1),
  message: z.string().trim().min(1),
  details: z.record(z.string(), z.unknown()).optional(),
});

export const apiErrorEnvelopeSchema = z.object({
  error: apiErrorDetailSchema,
});

export type ApiErrorDetail = z.infer<typeof apiErrorDetailSchema>;
export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;

/**
 * Builds the canonical standardized non-2xx API error envelope:
 * `{ error: { code, message, details? } }`.
 */
export function createErrorEnvelope(
  code: ApiErrorCode | (string & {}),
  message: string,
  details?: Record<string, unknown>,
): ApiErrorEnvelope {
  return details !== undefined
    ? { error: { code, message, details } }
    : { error: { code, message } };
}
