import crypto from "node:crypto";

export interface CreateOrderParams {
  amountPaise: number;
  currency: "INR";
  receipt: string;
  notes?: Record<string, string>;
}

export interface CreateOrderResult {
  providerOrderId: string;
}

export interface BookingOrderCreator {
  createOrder(params: CreateOrderParams): Promise<CreateOrderResult>;
}

class MockBookingOrderCreator implements BookingOrderCreator {
  async createOrder(params: CreateOrderParams): Promise<CreateOrderResult> {
    if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
      throw new Error("Order amountPaise must be a positive integer.");
    }
    const suffix = crypto.randomBytes(6).toString("hex");
    return { providerOrderId: `order_mock_${suffix}` };
  }
}

class RazorpayRestOrderCreator implements BookingOrderCreator {
  constructor(
    private readonly keyId: string,
    private readonly keySecret: string,
  ) {}

  async createOrder(params: CreateOrderParams): Promise<CreateOrderResult> {
    if (!Number.isInteger(params.amountPaise) || params.amountPaise <= 0) {
      throw new Error("Order amountPaise must be a positive integer.");
    }
    const authToken = Buffer.from(`${this.keyId}:${this.keySecret}`).toString(
      "base64",
    );
    const response = await fetch("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Basic ${authToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        amount: params.amountPaise,
        currency: params.currency,
        receipt: params.receipt,
        notes: params.notes,
      }),
    });

    if (!response.ok) {
      throw new Error(`Razorpay createOrder failed with HTTP ${response.status}`);
    }

    const data = (await response.json()) as { id?: string };
    if (!data.id) {
      throw new Error("Razorpay createOrder response missing order id.");
    }
    return { providerOrderId: data.id };
  }
}

export function getBookingOrderCreator(
  rawEnv: NodeJS.ProcessEnv = process.env,
): BookingOrderCreator {
  if (
    rawEnv.PAYMENT_PROVIDER === "razorpay" &&
    rawEnv.RAZORPAY_KEY_ID &&
    rawEnv.RAZORPAY_KEY_SECRET
  ) {
    return new RazorpayRestOrderCreator(
      rawEnv.RAZORPAY_KEY_ID,
      rawEnv.RAZORPAY_KEY_SECRET,
    );
  }

  return new MockBookingOrderCreator();
}
