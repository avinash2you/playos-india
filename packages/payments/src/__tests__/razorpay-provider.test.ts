import crypto from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MOCK_WEBHOOK_SECRET,
  MockPaymentProvider,
  RazorpayProvider,
  getPaymentProvider,
} from "../index";

function signPayload(rawBody: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
}

describe("PaymentProvider (RazorpayProvider & MockPaymentProvider)", () => {
  it("verifies valid HMAC-SHA256 webhook signatures in constant time and rejects tampered payloads/secrets", () => {
    const secret = "webhook-secret-top-32-characters";
    const mockFetch = vi.fn<typeof fetch>();
    const razorpay = new RazorpayProvider({
      keyId: "rzp_test_123",
      keySecret: "secret_123",
      webhookSecret: secret,
      fetchImpl: mockFetch,
    });
    const mock = new MockPaymentProvider(secret);

    const payload = JSON.stringify({
      event: "payment.captured",
      payload: { payment: { entity: { id: "pay_123", amount: 45000 } } },
    });
    const validSig = signPayload(payload, secret);

    expect(
      razorpay.verifyWebhookSignature({ rawBody: payload, signature: validSig }),
    ).toBe(true);
    expect(
      mock.verifyWebhookSignature({ rawBody: payload, signature: validSig }),
    ).toBe(true);

    // Tampered payload fails
    const tampered = payload.replace("45000", "100");
    expect(
      razorpay.verifyWebhookSignature({ rawBody: tampered, signature: validSig }),
    ).toBe(false);

    // Wrong secret fails
    const wrongSig = signPayload(payload, "wrong-secret");
    expect(
      razorpay.verifyWebhookSignature({ rawBody: payload, signature: wrongSig }),
    ).toBe(false);
    expect(
      razorpay.verifyWebhookSignature({ rawBody: payload, signature: "short" }),
    ).toBe(false);
  });

  it("sends exact integer paise payloads for createOrder, initiateRefund, and createPayout", async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "order_rzp_1",
            amount: 45000,
            currency: "INR",
            receipt: "PLY-1",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "rfnd_rzp_1",
            payment_id: "pay_1",
            amount: 48600,
            status: "processed",
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "pout_rzp_1",
            amount: 120000,
            reference_id: "STL-202612-01",
            status: "processing",
          }),
          { status: 200 },
        ),
      );

    const provider = new RazorpayProvider({
      keyId: "rzp_test_key",
      keySecret: "rzp_test_sec",
      webhookSecret: "wh_sec",
      razorpayXAccountNumber: "2323230012345",
      fetchImpl: fetchMock,
    });

    const order = await provider.createOrder({
      amountPaise: 45000,
      currency: "INR",
      receipt: "PLY-1",
    });
    expect(order.providerOrderId).toBe("order_rzp_1");
    expect(order.amountPaise).toBe(45000);

    const refund = await provider.initiateRefund({
      paymentId: "pay_1",
      amountPaise: 48600,
      receipt: "REF-1",
    });
    expect(refund.providerRefundId).toBe("rfnd_rzp_1");
    expect(refund.amountPaise).toBe(48600);

    const payout = await provider.createPayout({
      upiId: "arena@okaxis",
      beneficiaryName: "Gachibowli Smash Arena",
      amountPaise: 120000,
      currency: "INR",
      referenceId: "STL-202612-01",
    });
    expect(payout.providerPayoutId).toBe("pout_rzp_1");
    expect(payout.amountPaise).toBe(120000);

    // Verify floating-point paise fails fast on both providers
    await expect(
      provider.createOrder({
        amountPaise: 450.5,
        currency: "INR",
        receipt: "PLY-BAD",
      }),
    ).rejects.toThrow();

    const mock = new MockPaymentProvider(DEFAULT_MOCK_WEBHOOK_SECRET);
    await expect(
      mock.createOrder({
        amountPaise: 450.5,
        currency: "INR",
        receipt: "PLY-BAD",
      }),
    ).rejects.toThrow();
  });

  it("enforces Dev vs Prod key safety guards in getPaymentProvider", () => {
    const devMock = getPaymentProvider({
      APP_ENV: "development",
      NODE_ENV: "test",
      PAYMENT_PROVIDER: "mock",
    });
    expect(devMock.providerName).toBe("mock");

    expect(() =>
      getPaymentProvider({
        APP_ENV: "development",
        NODE_ENV: "development",
        PAYMENT_PROVIDER: "razorpay",
        RAZORPAY_KEY_ID: "rzp_live_forbidden",
        RAZORPAY_KEY_SECRET: "sec",
        RAZORPAY_WEBHOOK_SECRET: "wh",
      }),
    ).toThrow(/Forbidden/);

    expect(() =>
      getPaymentProvider({
        APP_ENV: "production",
        NODE_ENV: "production",
        PAYMENT_PROVIDER: "razorpay",
        RAZORPAY_KEY_ID: "rzp_test_forbidden",
        RAZORPAY_KEY_SECRET: "sec",
        RAZORPAY_WEBHOOK_SECRET: "wh",
      }),
    ).toThrow(/Forbidden/);
  });
});
