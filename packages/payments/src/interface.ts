import crypto from "node:crypto";
import { positivePaiseSchema } from "@playos/validators";

export interface CreateOrderRequest {
  amountPaise: number;
  currency: "INR";
  receipt: string;
  notes?: Record<string, string>;
}

export interface CreateOrderResponse {
  providerOrderId: string;
  amountPaise: number;
  currency: "INR";
  receipt: string;
  status: "created";
}

export interface VerifyWebhookSignatureRequest {
  rawBody: string | Buffer;
  signature: string;
  secret?: string;
}

export interface InitiateRefundRequest {
  paymentId: string;
  amountPaise: number;
  receipt?: string;
  notes?: Record<string, string>;
}

export interface InitiateRefundResponse {
  providerRefundId: string;
  paymentId: string;
  amountPaise: number;
  status: "processed" | "pending";
}

export interface CreatePayoutRequest {
  accountNumber?: string;
  upiId?: string;
  bankAccountNumber?: string;
  bankIfsc?: string;
  beneficiaryName: string;
  amountPaise: number;
  currency: "INR";
  referenceId: string;
  narration?: string;
}

export interface CreatePayoutResponse {
  providerPayoutId: string;
  referenceId: string;
  amountPaise: number;
  status: "processing" | "processed" | "queued" | "failed";
}

export interface PaymentProvider {
  readonly providerName: "razorpay" | "mock";
  createOrder(input: CreateOrderRequest): Promise<CreateOrderResponse>;
  verifyWebhookSignature(input: VerifyWebhookSignatureRequest): boolean;
  initiateRefund(input: InitiateRefundRequest): Promise<InitiateRefundResponse>;
  createPayout(input: CreatePayoutRequest): Promise<CreatePayoutResponse>;
}

export function assertPositiveIntegerPaise(amountPaise: number): number {
  return positivePaiseSchema.parse(amountPaise);
}

/**
 * Constant-time HMAC-SHA256 webhook signature verifier.
 */
export function verifyHmacSha256Signature(
  rawBody: string | Buffer,
  signature: string,
  secret: string,
): boolean {
  const normalizedSig = signature.trim().toLowerCase();
  if (!normalizedSig || !secret) {
    return false;
  }

  const expectedHex = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex")
    .toLowerCase();

  const expectedBuffer = Buffer.from(expectedHex, "utf8");
  const providedBuffer = Buffer.from(normalizedSig, "utf8");

  if (expectedBuffer.length !== providedBuffer.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuffer, providedBuffer);
}
