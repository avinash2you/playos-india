import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import postgres from "postgres";

interface E2EState {
  databaseUrl: string;
  baseUrl: string;
  staffPhone: string;
  playerPhone: string;
  otpCode: string;
  venueSlug: string;
  webhookSecret: string;
}

function readE2EState(): E2EState {
  const statePath =
    process.env.PLAYOS_E2E_STATE_FILE ||
    path.join(os.tmpdir(), "playos-e2e-state.json");
  return JSON.parse(fs.readFileSync(statePath, "utf8")) as E2EState;
}

function getCurrentIstDateString(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

test.describe("Branded Venue Booking to Venue OS QR/PIN Check-In", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("books tomorrow 18:00 IST slot via OTP + UPI webhook and checks in as venue_staff", async ({
    browser,
    page,
  }) => {
    const state = readE2EState();
    const externalHosts: string[] = [];
    const failedAssetUrls: string[] = [];
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];

    function attachMonitors(targetPage: import("@playwright/test").Page) {
      targetPage.on("console", (msg) => {
        if (msg.type() === "error") {
          consoleErrors.push(msg.text());
        }
      });
      targetPage.on("pageerror", (err) => {
        pageErrors.push(err.message);
      });
      targetPage.on("request", (req) => {
        const url = new URL(req.url());
        if (
          url.protocol.startsWith("http") &&
          url.hostname !== "127.0.0.1" &&
          url.hostname !== "localhost"
        ) {
          externalHosts.push(req.url());
        }
      });
      targetPage.on("response", (res) => {
        const reqUrl = res.url();
        if (reqUrl.includes("/_next/image") || reqUrl.includes("/images/")) {
          if (res.status() !== 200) {
            failedAssetUrls.push(`${res.status()} ${reqUrl}`);
          }
        }
      });
    }

    attachMonitors(page);

    // Deterministic mock Razorpay checkout SDK on window before navigation
    await page.addInitScript(() => {
      interface MockOrder {
        orderId: string;
        amount: number;
      }
      interface MockOptions {
        order_id: string;
        amount: number;
        handler?: (payload: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) => void;
      }
      const w = window as unknown as {
        __lastRazorpayOrder?: MockOrder;
        __triggerRazorpaySuccess?: () => void;
        Razorpay?: new (options: MockOptions) => { open: () => void };
      };
      w.Razorpay = class MockRazorpay {
        private readonly options: MockOptions;
        constructor(options: MockOptions) {
          this.options = options;
        }
        open() {
          w.__lastRazorpayOrder = {
            orderId: this.options.order_id,
            amount: this.options.amount,
          };
          w.__triggerRazorpaySuccess = () => {
            this.options.handler?.({
              razorpay_payment_id: `pay_e2e_${Date.now()}`,
              razorpay_order_id: this.options.order_id,
              razorpay_signature: "sig_e2e_mock",
            });
          };
        }
      };
    });

    // 1. Open seeded venue on 390x844 mobile viewport
    await page.goto(`${state.baseUrl}/v/${state.venueSlug}`);
    await expect(
      page.getByRole("heading", { name: "Smash Arena Gachibowli" }),
    ).toBeVisible();
    await expect(page.getByText("0% Direct Booking Fee")).toBeVisible();

    // Assert rendered local WebP hero image loaded properly with 200 status
    await expect
      .poll(async () =>
        page.evaluate(() => {
          const imgs = Array.from(document.querySelectorAll("img"));
          return (
            imgs.length > 0 &&
            imgs.every((img) => img.complete && img.naturalWidth > 0)
          );
        }),
      )
      .toBe(true);

    // 2. Switch to Tomorrow IST date and pick 18:00 IST (6:00 PM) on Court 1
    await page.getByRole("button", { name: /Tomorrow/i }).click();
    const court1Section = page.locator('section[aria-label="Court 1"]');
    await expect(court1Section).toBeVisible();

    const slot6Pm = court1Section.getByRole("button", { name: /6:00 PM/i });
    await expect(slot6Pm).toBeEnabled();
    await slot6Pm.click();

    // 3. Complete inline mocked OTP inside CheckoutDrawer
    await expect(page.getByText("Complete Court Booking")).toBeVisible();
    const phoneDigits = state.playerPhone.replace("+91", "");
    await page
      .getByLabel("Mobile number for quick login")
      .fill(phoneDigits);
    await page.getByRole("button", { name: "Get OTP" }).click();

    const otpInput = page.getByLabel("6-digit quick login OTP");
    await expect(otpInput).toBeVisible();
    await otpInput.fill(state.otpCode);

    // Wait for Redis + DB hold to complete and Pay button to enable
    const payButton = page.getByRole("button", { name: /Pay via UPI/i });
    await expect(payButton).toBeEnabled();
    await expect(page.getByTestId("checkout-total-inr")).toContainText("500");

    // 4. Launch mocked Razorpay checkout and fire signed payment.captured webhook
    await payButton.click();

    await page.waitForFunction(() => {
      const w = window as unknown as { __lastRazorpayOrder?: unknown };
      return Boolean(w.__lastRazorpayOrder);
    });

    const razorpayOrder = await page.evaluate(() => {
      const w = window as unknown as {
        __lastRazorpayOrder: { orderId: string; amount: number };
      };
      return w.__lastRazorpayOrder;
    });

    const webhookPayload = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: `pay_e2e_${Date.now()}`,
            order_id: razorpayOrder.orderId,
            amount: razorpayOrder.amount,
          },
        },
      },
    });
    const webhookSig = crypto
      .createHmac("sha256", state.webhookSecret)
      .update(webhookPayload)
      .digest("hex");

    const webhookRes = await page.request.post(
      `${state.baseUrl}/api/webhooks/razorpay`,
      {
        data: webhookPayload,
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": webhookSig,
        },
      },
    );
    expect(webhookRes.status()).toBe(200);
    expect(await webhookRes.json()).toEqual({ received: true });

    // Trigger Razorpay checkout success handler -> navigates to /bookings/[id]
    await Promise.all([
      page.waitForURL(/\/bookings\/[0-9a-f-]+$/),
      page.evaluate(() => {
        const w = window as unknown as {
          __triggerRazorpaySuccess?: () => void;
        };
        w.__triggerRazorpaySuccess?.();
      }),
    ]);

    const bookingUrlMatch = page.url().match(/\/bookings\/([0-9a-f-]+)$/);
    expect(bookingUrlMatch).not.toBeNull();
    const bookingId = bookingUrlMatch![1]!;

    // 5. Read QR pass SVG and 6-digit Check-In PIN on /bookings/[id]
    await expect(page.getByTestId("booking-pass-card")).toBeVisible();
    await expect(page.getByText("Booking Confirmed")).toBeVisible();
    const bookingRef = (
      await page.getByTestId("booking-reference").innerText()
    ).trim();
    const checkInPin = (
      await page.getByTestId("checkin-pin").innerText()
    ).trim();
    expect(checkInPin).toMatch(/^\d{6}$/);

    const qrRectCount = await page
      .getByTestId("qr-quiet-zone")
      .locator("svg rect")
      .count();
    expect(qrRectCount).toBeGreaterThan(20);

    // Advance this test booking's slot_date to today's IST date so unmodified
    // reception check-in API (`slotDate === todayIst`) validates it cleanly on arrival.
    const todayIst = getCurrentIstDateString();
    const pgClient = postgres(state.databaseUrl, { max: 1 });
    try {
      await pgClient`
        UPDATE bookings
        SET slot_date = ${todayIst}
        WHERE id = ${bookingId}
      `;
    } finally {
      await pgClient.end();
    }

    // 6. Open fresh mobile receptionist session as venue_staff on /dashboard/check-in
    const staffContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const staffPage = await staffContext.newPage();
    attachMonitors(staffPage);

    try {
      await staffPage.goto(`${state.baseUrl}/dashboard/check-in`);
      await staffPage.waitForURL(/\/login\?next=%2Fdashboard%2Fcheck-in/);

      const staffDigits = state.staffPhone.replace("+91", "");
      await staffPage.locator("#venue-login-phone").fill(staffDigits);
      await staffPage.getByRole("button", { name: "Send OTP" }).click();

      const firstOtpCell = staffPage.getByLabel("OTP digit 1");
      await expect(firstOtpCell).toBeVisible();
      await Promise.all([
        staffPage.waitForURL(/\/dashboard\/check-in$/),
        firstOtpCell.fill(state.otpCode),
      ]);

      await expect(
        staffPage.getByRole("heading", { name: "Player QR & PIN Check-In" }),
      ).toBeVisible();

      // 7. Select Court 1 & validate check-in with the 6-digit PIN read from /bookings/[id]
      await staffPage
        .locator("#checkin-court-select")
        .selectOption({ label: "Smash Arena Gachibowli — Court 1 (Badminton)" });
      await staffPage.getByRole("tab", { name: "Enter 6-Digit PIN" }).click();
      await staffPage.locator("#checkin-pin-input").fill(checkInPin);
      await staffPage.getByRole("button", { name: "Verify & Check In" }).click();

      const successCard = staffPage.getByTestId("checkin-success-card");
      await expect(successCard).toBeVisible();
      await expect(successCard).toContainText("Verified — Allow Entry");
      await expect(successCard).toContainText(bookingRef);
      await expect(successCard).toContainText("Checked In");
    } finally {
      await staffContext.close();
    }

    // 8. Verify DB state & player booking pass now reflect checked_in
    const verifyPg = postgres(state.databaseUrl, { max: 1 });
    try {
      const [row] = await verifyPg`
        SELECT status, checked_in_at FROM bookings WHERE id = ${bookingId} LIMIT 1
      `;
      expect(row?.status).toBe("checked_in");
      expect(row?.checked_in_at).toBeTruthy();
    } finally {
      await verifyPg.end();
    }

    await page.reload();
    await expect(page.getByText("Checked In")).toBeVisible();

    expect(failedAssetUrls).toEqual([]);
    expect(externalHosts).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
