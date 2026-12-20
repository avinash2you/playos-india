import type { PaymentProvider } from "./interface";
import { MockPaymentProvider, DEFAULT_MOCK_WEBHOOK_SECRET } from "./mock-provider";
import { RazorpayProvider } from "./razorpay-provider";

export {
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
export { DEFAULT_MOCK_WEBHOOK_SECRET, MockPaymentProvider } from "./mock-provider";
export { RazorpayProvider, type RazorpayProviderConfig } from "./razorpay-provider";
export {
  LedgerValidationError,
  assertBalancedLedgerLines,
  buildConfirmedBookingLedgerLines,
  computeBookingFeeAttribution,
  postBalancedLedgerTransaction,
  recordConfirmedBookingLedger,
  type LedgerPostingLine,
  type LedgerRepository,
  type PersistedLedgerEntry,
  type PlatformAndVenueLedgerAccounts,
} from "./ledger";
export {
  buildFullRefundLedgerLines,
  computeFullRefundAmountPaise,
  recordFullBookingRefundLedger,
  type FullRefundCalculationInput,
  type FullRefundCalculationResult,
} from "./refunds";

/**
 * Resolves the configured PaymentProvider based strictly on environment variables.
 * Never allows mock provider fallback when `APP_ENV === "production"`.
 */
export function getPaymentProvider(
  rawEnv: NodeJS.ProcessEnv = process.env,
): PaymentProvider {
  const mode = rawEnv.PAYMENT_PROVIDER ?? "mock";

  if (mode === "razorpay" || rawEnv.APP_ENV === "production") {
    const keyId = rawEnv.RAZORPAY_KEY_ID?.trim() ?? "";
    const keySecret = rawEnv.RAZORPAY_KEY_SECRET?.trim() ?? "";
    const webhookSecret = rawEnv.RAZORPAY_WEBHOOK_SECRET?.trim() ?? "";

    if (rawEnv.APP_ENV === "development" && keyId.startsWith("rzp_live_")) {
      throw new Error(
        "Forbidden: live Razorpay key (rzp_live_) cannot be used when APP_ENV=development.",
      );
    }

    if (rawEnv.APP_ENV === "production" && keyId.startsWith("rzp_test_")) {
      throw new Error(
        "Forbidden: test Razorpay key (rzp_test_) cannot be used when APP_ENV=production.",
      );
    }

    return new RazorpayProvider({
      keyId,
      keySecret,
      webhookSecret,
      razorpayXAccountNumber: rawEnv.RAZORPAYX_ACCOUNT_NUMBER?.trim(),
    });
  }

  return new MockPaymentProvider(
    rawEnv.RAZORPAY_WEBHOOK_SECRET?.trim() || DEFAULT_MOCK_WEBHOOK_SECRET,
  );
}
