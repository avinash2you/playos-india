import { z } from "zod";
import {
  istDateSchema,
  nonNegativePaiseSchema,
  positivePaiseSchema,
  slotTimeSchema,
  uuidSchema,
} from "./common";

export const holdBookingInputSchema = z.object({
  courtId: uuidSchema,
  slotDate: istDateSchema,
  startTime: slotTimeSchema,
  bookingSource: z.enum(["direct_link", "marketplace"]).default("direct_link"),
});

export type HoldBookingInput = z.infer<typeof holdBookingInputSchema>;

export const holdBookingResponseSchema = z.object({
  bookingId: z.string().uuid(),
  bookingReference: z.string(),
  razorpayOrderId: z.string(),
  expiresAt: z.string().datetime(),
  basePricePaise: nonNegativePaiseSchema,
  platformFeePaise: nonNegativePaiseSchema,
  totalPricePaise: positivePaiseSchema,
  holdTtlSeconds: z.number().int().positive(),
});

export type HoldBookingResponse = z.infer<typeof holdBookingResponseSchema>;
