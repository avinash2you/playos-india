import crypto from "node:crypto";
import {
  assertPositiveIntegerPaise,
  verifyHmacSha256Signature,
  type CreateOrderRequest,
  type CreateOrderResponse,
  type CreatePayoutRequest,
  type CreatePayoutResponse,
  type InitiateRefundRequest,
  type InitiateRefundResponse,
  type PaymentProvider,
  type VerifyWebhookSignatureRequest,
} from "./interface";

export const DEFAULT_MOCK_WEBHOOK_SECRET = "playos-mock-razorpay-webhook-secret";

export class MockPaymentProvider implements PaymentProvider {
  public readonly providerName = "mock" as const;

  constructor(
    private readonly webhookSecret: string = DEFAULT_MOCK_WEBHOOK_SECRET,
  ) {}

  async createOrder(input: CreateOrderRequest): Promise<CreateOrderResponse> {
    const amountPaise = assertPositiveIntegerPaise(input.amountPaise);
    const suffix = crypto.randomBytes(5).toString("hex");
    return {
      providerOrderId: `order_mock_${suffix}`,
      amountPaise,
      currency: "INR",
      receipt: input.receipt,
      status: "created",
    };
  }

  verifyWebhookSignature(input: VerifyWebhookSignatureRequest): boolean {
    const secret = input.secret ?? this.webhookSecret;
    return verifyHmacSha256Signature(input.rawBody, input.signature, secret);
  }

  async initiateRefund(
    input: InitiateRefundRequest,
  ): Promise<InitiateRefundResponse> {
    const amountPaise = assertPositiveIntegerPaise(input.amountPaise);
    const suffix = crypto.randomBytes(5).toString("hex");
    return {
      providerRefundId: `rfnd_mock_${suffix}`,
      paymentId: input.paymentId,
      amountPaise,
      status: "processed",
    };
  }

  async createPayout(input: CreatePayoutRequest): Promise<CreatePayoutResponse> {
    const amountPaise = assertPositiveIntegerPaise(input.amountPaise);
    if (!input.upiId && !(input.bankAccountNumber && input.bankIfsc)) {
      throw new Error(
        "Either upiId or bankAccountNumber + bankIfsc is required for payout.",
      );
    }
    const suffix = crypto.randomBytes(5).toString("hex");
    return {
      providerPayoutId: `pout_mock_${suffix}`,
      referenceId: input.referenceId,
      amountPaise,
      status: "processed",
    };
  }
}
