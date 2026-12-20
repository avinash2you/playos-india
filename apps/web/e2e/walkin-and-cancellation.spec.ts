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

function getTomorrowIstDateString(now: Date = new Date()): string {
  const todayIso = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
  const [yStr, mStr, dStr] = todayIso.split("-");
  const noonUtc = Date.UTC(Number(yStr), Number(mStr) - 1, Number(dStr), 6, 0, 0);
  const tomorrow = new Date(noonUtc + 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(tomorrow);
}

test.describe("Venue OS Walk-In Collision & 100% Player Cancellation Refund", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("staff 1-tap walk-in blocks public booking and player 100% refund re-opens slot", async ({
    browser,
    page,
  }) => {
    const state = readE2EState();
    const tomorrowIst = getTomorrowIstDateString();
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

    // Part 1: Receptionist creates 1-tap walk-in for tomorrow's 7:00 PM IST slot on Court 1
    const staffContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
    });
    const staffPage = await staffContext.newPage();
    attachMonitors(staffPage);

    try {
      await staffPage.goto(`${state.baseUrl}/dashboard/grid`);
      await staffPage.waitForURL(/\/login\?next=%2Fdashboard%2Fgrid/);

      const staffDigits = state.staffPhone.replace("+91", "");
      await staffPage.locator("#venue-login-phone").fill(staffDigits);
      await staffPage.getByRole("button", { name: "Send OTP" }).click();

      const firstOtpCell = staffPage.getByLabel("OTP digit 1");
      await expect(firstOtpCell).toBeVisible();
      await Promise.all([
        staffPage.waitForURL(/\/dashboard\/grid$/),
        firstOtpCell.fill(state.otpCode),
      ]);

      await expect(
        staffPage.getByRole("heading", { name: "Live Receptionist Schedule" }),
      ).toBeVisible();

      // Switch staff schedule grid to tomorrow IST
      await staffPage.getByLabel("Schedule date (IST)").fill(tomorrowIst);

      const staffCourt1 = staffPage.locator("section", {
        has: staffPage.getByRole("heading", { name: "Court 1" }),
      });
      const staff7PmSlot = staffCourt1.getByRole("button", {
        name: /7:00 PM/i,
      });
      await expect(staff7PmSlot).toBeEnabled();
      await expect(staff7PmSlot).toHaveAttribute("data-slot-visual", "available");
      await staff7PmSlot.click();

      // Complete 1-Tap Walk-In Dialog
      await expect(
        staffPage.getByRole("heading", { name: /1-Tap Walk-In Booking/i }),
      ).toBeVisible();
      await staffPage.locator("#walkin-phone").fill("9876500001");
      await staffPage.locator("#walkin-name").fill("Walk-In Customer");
      await staffPage.getByRole("button", { name: "Cash", exact: true }).click();
      await staffPage.getByRole("button", { name: "Confirm Walk-In" }).click();

      await expect(staff7PmSlot).toHaveAttribute("data-slot-visual", "walk-in");
      await expect(staff7PmSlot).toContainText("Walk-In");
    } finally {
      await staffContext.close();
    }

    // Part 2: Player opens /v/smash-arena-gachibowli, sees 7:00 PM blocked as Booked,
    // then books 8:00 PM, pays via UPI webhook, cancels for 100% refund, and sees 8:00 PM re-open!
    attachMonitors(page);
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
              razorpay_payment_id: `pay_cancel_e2e_${Date.now()}`,
              razorpay_order_id: this.options.order_id,
              razorpay_signature: "sig_e2e_mock",
            });
          };
        }
      };
    });

    await page.goto(`${state.baseUrl}/v/${state.venueSlug}`);
    await page.getByRole("button", { name: /Tomorrow/i }).click();

    const publicCourt1 = page.locator('section[aria-label="Court 1"]');
    await expect(publicCourt1).toBeVisible();

    const public7Pm = publicCourt1.getByRole("button", { name: /7:00 PM/i });
    await expect(public7Pm).toBeDisabled();
    await expect(public7Pm).toHaveAttribute("data-status", "booked");
    await expect(public7Pm).toContainText("Booked");

    // Select available 8:00 PM slot for booking & cancellation test
    const public8Pm = publicCourt1.getByRole("button", { name: /8:00 PM/i });
    await expect(public8Pm).toBeEnabled();
    await expect(public8Pm).toHaveAttribute("data-status", "available");
    await public8Pm.click();

    // Sign in via inline quick OTP in CheckoutDrawer
    await page
      .getByLabel("Mobile number for quick login")
      .fill(state.playerPhone.replace("+91", ""));
    await page.getByRole("button", { name: "Get OTP" }).click();
    const otpInput = page.getByLabel("6-digit quick login OTP");
    await expect(otpInput).toBeVisible();
    await otpInput.fill(state.otpCode);

    const payButton = page.getByRole("button", { name: /Pay via UPI/i });
    await expect(payButton).toBeEnabled();
    await payButton.click();

    await page.waitForFunction(() => {
      const w = window as unknown as { __lastRazorpayOrder?: unknown };
      return Boolean(w.__lastRazorpayOrder);
    });
    const order = await page.evaluate(() => {
      const w = window as unknown as {
        __lastRazorpayOrder: { orderId: string; amount: number };
      };
      return w.__lastRazorpayOrder;
    });

    const webhookBody = JSON.stringify({
      event: "payment.captured",
      payload: {
        payment: {
          entity: {
            id: `pay_cancel_e2e_${Date.now()}`,
            order_id: order.orderId,
            amount: order.amount,
          },
        },
      },
    });
    const sig = crypto
      .createHmac("sha256", state.webhookSecret)
      .update(webhookBody)
      .digest("hex");

    const webhookRes = await page.request.post(
      `${state.baseUrl}/api/webhooks/razorpay`,
      {
        data: webhookBody,
        headers: {
          "Content-Type": "application/json",
          "x-razorpay-signature": sig,
        },
      },
    );
    expect(webhookRes.status()).toBe(200);

    await Promise.all([
      page.waitForURL(/\/bookings\/[0-9a-f-]+$/),
      page.evaluate(() => {
        const w = window as unknown as {
          __triggerRazorpaySuccess?: () => void;
        };
        w.__triggerRazorpaySuccess?.();
      }),
    ]);

    const bookingIdMatch = page.url().match(/\/bookings\/([0-9a-f-]+)$/);
    expect(bookingIdMatch).not.toBeNull();
    const cancelledBookingId = bookingIdMatch![1]!;

    // Cancel confirmed booking and verify 100% refund receipt
    await expect(page.getByText("Booking Confirmed")).toBeVisible();
    await page.getByRole("button", { name: "Cancel Booking" }).click();

    const guaranteeBanner = page.getByTestId("refund-guarantee-banner");
    await expect(guaranteeBanner).toBeVisible();
    await expect(guaranteeBanner).toContainText("100% Full Refund");
    await expect(guaranteeBanner).toContainText("500");

    await page.getByRole("button", { name: /Confirm 100% Refund/i }).click();

    const passReceipt = page.getByTestId("pass-refund-receipt");
    await expect(passReceipt).toBeVisible();
    await expect(passReceipt).toContainText("Cancelled & Refunded");
    await expect(passReceipt).toContainText("500");

    // Revisit public venue page -> 8:00 PM slot is Available again; 7:00 PM remains Booked
    await page.getByRole("link", { name: "Book Another Slot" }).click();
    await page.waitForURL(new RegExp(`/v/${state.venueSlug}$`));
    await page.getByRole("button", { name: /Tomorrow/i }).click();

    await expect(publicCourt1).toBeVisible();
    await expect(
      publicCourt1.getByRole("button", { name: /8:00 PM/i }),
    ).toBeEnabled();
    await expect(
      publicCourt1.getByRole("button", { name: /8:00 PM/i }),
    ).toHaveAttribute("data-status", "available");
    await expect(
      publicCourt1.getByRole("button", { name: /7:00 PM/i }),
    ).toBeDisabled();

    // Assert database statuses & balanced double-entry ledger invariant (SUM(debit) === SUM(credit))
    const pgSql = postgres(state.databaseUrl, { max: 1 });
    try {
      const [cancelledRow] = await pgSql`
        SELECT status, total_price_paise FROM bookings WHERE id = ${cancelledBookingId} LIMIT 1
      `;
      expect(cancelledRow?.status).toBe("cancelled");
      expect(cancelledRow?.total_price_paise).toBe(50000);

      const [ledgerTotals] = await pgSql`
        SELECT
          COUNT(*)::int AS entry_count,
          COALESCE(SUM(CASE WHEN entry_type = 'debit' THEN amount_paise ELSE 0 END), 0)::bigint AS total_debit,
          COALESCE(SUM(CASE WHEN entry_type = 'credit' THEN amount_paise ELSE 0 END), 0)::bigint AS total_credit
        FROM ledger_entries
      `;
      expect(ledgerTotals?.entry_count).toBeGreaterThanOrEqual(4);
      expect(BigInt(ledgerTotals?.total_debit ?? 0)).toBeGreaterThan(0n);
      expect(ledgerTotals?.total_debit).toBe(ledgerTotals?.total_credit);
    } finally {
      await pgSql.end();
    }

    expect(failedAssetUrls).toEqual([]);
    expect(externalHosts).toEqual([]);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
