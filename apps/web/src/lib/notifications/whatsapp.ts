import crypto from "node:crypto";
import {
  notificationLogs,
  type AnyPlayosDb,
  type DbClient,
} from "@playos/db";

export interface WhatsAppTicketRequest {
  recipientPhone: string;
  bookingReference: string;
  venueName: string;
  courtName: string;
  slotDate: string;
  startTime: string;
  checkInPin: string;
  qrToken: string;
}

export interface WhatsAppSendResult {
  externalMessageId: string | null;
  status: "dispatched" | "failed";
  errorMessage?: string;
}

export interface NotificationProvider {
  readonly providerName: "meta_whatsapp" | "mock";
  sendBookingTicket(
    request: WhatsAppTicketRequest,
  ): Promise<WhatsAppSendResult>;
}

export const BOOKING_TICKET_TEMPLATE_NAME = "booking_ticket_v1";

export class MockWhatsAppAdapter implements NotificationProvider {
  public readonly providerName = "mock" as const;

  async sendBookingTicket(
    _request: WhatsAppTicketRequest,
  ): Promise<WhatsAppSendResult> {
    const suffix = crypto.randomBytes(6).toString("hex");
    return {
      externalMessageId: `wamid.mock_${suffix}`,
      status: "dispatched",
    };
  }
}

export class MetaWhatsAppCloudAdapter implements NotificationProvider {
  public readonly providerName = "meta_whatsapp" as const;
  private readonly fetchImpl: typeof fetch;

  constructor(
    private readonly config: {
      accessToken: string;
      phoneNumberId: string;
      fetchImpl?: typeof fetch;
    },
  ) {
    if (!config.accessToken || !config.phoneNumberId) {
      throw new Error(
        "MetaWhatsAppCloudAdapter requires WHATSAPP_CLOUD_API_TOKEN and WHATSAPP_PHONE_NUMBER_ID.",
      );
    }
    this.fetchImpl = config.fetchImpl ?? fetch;
  }

  async sendBookingTicket(
    request: WhatsAppTicketRequest,
  ): Promise<WhatsAppSendResult> {
    const endpoint = `https://graph.facebook.com/v20.0/${encodeURIComponent(
      this.config.phoneNumberId,
    )}/messages`;

    try {
      const response = await this.fetchImpl(endpoint, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${this.config.accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: request.recipientPhone.replace(/^\+/, ""),
          type: "template",
          template: {
            name: BOOKING_TICKET_TEMPLATE_NAME,
            language: { code: "en" },
            components: [
              {
                type: "body",
                parameters: [
                  { type: "text", text: request.bookingReference },
                  { type: "text", text: request.venueName },
                  { type: "text", text: request.courtName },
                  {
                    type: "text",
                    text: `${request.slotDate} ${request.startTime}`,
                  },
                  { type: "text", text: request.checkInPin },
                ],
              },
            ],
          },
        }),
      });

      if (!response.ok) {
        return {
          externalMessageId: null,
          status: "failed",
          errorMessage: `Meta WhatsApp HTTP ${response.status}`,
        };
      }

      const data = (await response.json()) as {
        messages?: Array<{ id?: string }>;
      };

      return {
        externalMessageId: data.messages?.[0]?.id ?? null,
        status: "dispatched",
      };
    } catch (error) {
      return {
        externalMessageId: null,
        status: "failed",
        errorMessage:
          error instanceof Error ? error.message : "WhatsApp dispatch error",
      };
    }
  }
}

export function getNotificationProvider(
  rawEnv: NodeJS.ProcessEnv = process.env,
): NotificationProvider {
  if (rawEnv.NOTIFICATION_PROVIDER === "meta_whatsapp") {
    return new MetaWhatsAppCloudAdapter({
      accessToken: rawEnv.WHATSAPP_CLOUD_API_TOKEN?.trim() ?? "",
      phoneNumberId: rawEnv.WHATSAPP_PHONE_NUMBER_ID?.trim() ?? "",
    });
  }
  return new MockWhatsAppAdapter();
}

/**
 * Sends a WhatsApp ticket notification and persists the dispatch attempt
 * inside PostgreSQL `notification_logs`.
 */
export async function dispatchAndLogBookingTicket(
  options: WhatsAppTicketRequest & {
    db: DbClient | AnyPlayosDb;
    bookingId: string;
    provider?: NotificationProvider;
    templateName?: string;
  },
): Promise<WhatsAppSendResult> {
  const provider = options.provider ?? getNotificationProvider();
  let sendResult: WhatsAppSendResult;

  try {
    sendResult = await provider.sendBookingTicket({
      recipientPhone: options.recipientPhone,
      bookingReference: options.bookingReference,
      venueName: options.venueName,
      courtName: options.courtName,
      slotDate: options.slotDate,
      startTime: options.startTime,
      checkInPin: options.checkInPin,
      qrToken: options.qrToken,
    });
  } catch (error) {
    sendResult = {
      externalMessageId: null,
      status: "failed",
      errorMessage:
        error instanceof Error ? error.message : "Notification dispatch failed",
    };
  }

  await options.db.insert(notificationLogs).values({
    bookingId: options.bookingId,
    recipientPhone: options.recipientPhone,
    channel: "whatsapp",
    templateName: options.templateName ?? BOOKING_TICKET_TEMPLATE_NAME,
    externalMessageId: sendResult.externalMessageId,
    status: sendResult.status,
  });

  return sendResult;
}
