import { NextResponse } from "next/server";
import { createErrorEnvelope, sendOtpSchema } from "@playos/validators";
import {
  OtpRateLimitError,
  getDefaultOtpService,
} from "@/lib/auth/otp-provider";

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json(
      createErrorEnvelope("VALIDATION_ERROR", "Request body must be valid JSON."),
      { status: 400 },
    );
  }

  const parsed = sendOtpSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        "Invalid Indian mobile number. Expected +91XXXXXXXXXX.",
        { issues: parsed.error.flatten().fieldErrors },
      ),
      { status: 400 },
    );
  }

  try {
    const { ttlSeconds } = await getDefaultOtpService().sendOtp(parsed.data.phone);
    return NextResponse.json(
      {
        success: true,
        message: `OTP dispatched successfully. Valid for ${ttlSeconds} seconds.`,
      },
      { status: 200 },
    );
  } catch (err) {
    if (err instanceof OtpRateLimitError) {
      return NextResponse.json(
        createErrorEnvelope("TOO_MANY_REQUESTS", err.message, {
          retryAfterSeconds: err.retryAfterSeconds,
        }),
        {
          status: 429,
          headers: {
            "Retry-After": String(err.retryAfterSeconds),
          },
        },
      );
    }

    return NextResponse.json(
      createErrorEnvelope("INTERNAL_ERROR", "Failed to dispatch OTP."),
      { status: 500 },
    );
  }
}
