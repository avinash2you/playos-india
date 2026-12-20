import { z } from "zod";
import {
  indianPhoneSchema,
  sixDigitCodeSchema,
  uuidSchema,
} from "./common";
import { userRoleSchema } from "./enums";

export const sendOtpSchema = z.object({
  phone: indianPhoneSchema,
});
export type SendOtpInput = z.infer<typeof sendOtpSchema>;

export const verifyOtpSchema = z.object({
  phone: indianPhoneSchema,
  otp: sixDigitCodeSchema,
  fullName: z.string().trim().min(1).max(100).optional(),
});
export type VerifyOtpInput = z.infer<typeof verifyOtpSchema>;

export const userDtoSchema = z.object({
  id: uuidSchema,
  phone: indianPhoneSchema,
  fullName: z.string().nullable(),
  role: userRoleSchema,
});
export type UserDTO = z.infer<typeof userDtoSchema>;

export const sessionPayloadSchema = z.object({
  userId: uuidSchema,
  phone: indianPhoneSchema,
  role: userRoleSchema,
  iat: z.number().int().nonnegative(),
  exp: z.number().int().positive(),
});
export type SessionPayload = z.infer<typeof sessionPayloadSchema>;
