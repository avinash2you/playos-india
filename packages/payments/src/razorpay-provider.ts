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

export interface RazorpayProviderConfig {
  keyId: string;
  keySecret: string;
  webhookSecret: string;
  razorpayXAccountNumber?: string;
  baseUrl?: string;
  fetchImpl?: typeof fetch;
}

export class RazorpayProvider implements PaymentProvider {
  public readonly providerName = "razorpay" as const;
  private readonly baseUrl: string;
  private readonly fetchImpl: typeof fetch;

  constructor(private readonly config: RazorpayProviderConfig) {
    if (!config.keyId || !config.keySecret || !config.webhookSecret) {
      throw new Error(
        "RazorpayProvider requires keyId, keySecret, and webhookSecret.",
      );
    }
    this.baseUrl = (config.baseUrl ?? "https://api.razorpay.com/v1").replace(
      /\/+$/,
      "",
    );
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  private getAuthHeader(): string {
    return `Basic ${Buffer.from(
      `${this.config.keyId}:${this.config.keySecret}`,
    ).toString("base64")}`;
  }

  private async postJson<T>(
    path: string,
    body: Record<string, unknown>,
    extraHeaders?: Record<string, string>,
  ): Promise<T> {
    const response = await this.fetchImpl(`${this.baseUrl}${path}`, {
      method: "POST",
      headers: {
        Authorization: this.getAuthHeader(),
        "Content-Type": "application/json",
        ...extraHeaders,
      },
      body: JSON.stringify(body),
    });

    if (!response.ok) {
      const errorText = await response.text().catch(() => "");
      throw new Error(
        `Razorpay API ${path} failed (${response.status}): ${errorText || response.statusText}`,
      );
    }

    return (await response.json()) as T;
  }

  async createOrder(input: CreateOrderRequest): Promise<CreateOrderResponse> {
    const amountPaise = assertPositiveIntegerPaise(input.amountPaise);
    const data = await this.postJson<{
      id: string;
      amount: number;
      currency: string;
      receipt: string;
    }>("/orders", {
      amount: amountPaise,
      currency: input.currency,
      receipt: input.receipt,
      notes: input.notes ?? {},
    });

    return {
      providerOrderId: data.id,
      amountPaise: Number(data.amount),
      currency: "INR",
      receipt: data.receipt ?? input.receipt,
      status: "created",
    };
  }

  verifyWebhookSignature(input: VerifyWebhookSignatureRequest): boolean {
    const secret = input.secret ?? this.config.webhookSecret;
    return verifyHmacSha256Signature(input.rawBody, input.signature, secret);
  }

  async initiateRefund(
    input: InitiateRefundRequest,
  ): Promise<InitiateRefundResponse> {
    const amountPaise = assertPositiveIntegerPaise(input.amountPaise);
    const data = await this.postJson<{
      id: string;
      payment_id?: string;
      amount: number;
      status?: string;
    }>(`/payments/${encodeURIComponent(input.paymentId)}/refund`, {
      amount: amountPaise,
      speed: "optimum",
      receipt: input.receipt,
      notes: input.notes ?? {},
    });

    return {
      providerRefundId: data.id,
      paymentId: data.payment_id ?? input.paymentId,
      amountPaise: Number(data.amount),
      status: data.status === "processed" ? "processed" : "pending",
    };
  }

  async createPayout(input: CreatePayoutRequest): Promise<CreatePayoutResponse> {
    const amountPaise = assertPositiveIntegerPaise(input.amountPaise);
    const sourceAccountNumber =
      input.accountNumber ?? this.config.razorpayXAccountNumber;

    if (!sourceAccountNumber) {
      throw new Error(
        "RAZORPAYX_ACCOUNT_NUMBER is required to initiate RazorpayX payouts.",
      );
    }

    if (!input.upiId && !(input.bankAccountNumber && input.bankIfsc)) {
      throw new Error(
        "Either upiId or bankAccountNumber + bankIfsc is required for payout.",
      );
    }

    const mode = input.upiId ? "UPI" : "IMPS";
    const fundAccount = input.upiId
      ? {
          account_type: "vpa",
          vpa: { address: input.upiId },
          contact: { name: input.beneficiaryName, type: "vendor" },
        }
      : {
          account_type: "bank_account",
          bank_account: {
            name: input.beneficiaryName,
            ifsc: input.bankIfsc,
            account_number: input.bankAccountNumber,
          },
          contact: { name: input.beneficiaryName, type: "vendor" },
        };

    const data = await this.postJson<{
      id: string;
      amount: number;
      reference_id?: string;
      status?: string;
    }>(
      "/payouts",
      {
        account_number: sourceAccountNumber,
        amount: amountPaise,
        currency: input.currency,
        mode,
        purpose: "payout",
        fund_account: fundAccount,
        queue_if_low_balance: true,
        reference_id: input.referenceId,
        narration: input.narration ?? "PlayOS T+1 Venue Settlement",
      },
      {
        "X-Payout-Idempotency": input.referenceId,
      },
    );

    const status =
      data.status === "processed" ||
      data.status === "processing" ||
      data.status === "queued" ||
      data.status === "failed"
        ? data.status
        : "processing";

    return {
      providerPayoutId: data.id,
      referenceId: data.reference_id ?? input.referenceId,
      amountPaise: Number(data.amount),
      status,
    };
  }
}
