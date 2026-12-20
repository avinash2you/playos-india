import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb, users } from "@playos/db";
import {
  createErrorEnvelope,
  userDtoSchema,
  userRoleSchema,
  verifyOtpSchema,
} from "@playos/validators";
import { getDefaultOtpService } from "@/lib/auth/otp-provider";
import {
  SESSION_COOKIE_NAME,
  buildSessionCookieOptions,
  signSessionToken,
} from "@/lib/auth/session";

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

  const parsed = verifyOtpSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      createErrorEnvelope(
        "VALIDATION_ERROR",
        "Invalid phone number or 6-digit OTP.",
        { issues: parsed.error.flatten().fieldErrors },
      ),
      { status: 400 },
    );
  }

  const { phone, otp, fullName } = parsed.data;
  const isValidOtp = await getDefaultOtpService().verifyOtp(phone, otp);
  if (!isValidOtp) {
    return NextResponse.json(
      createErrorEnvelope("UNAUTHORIZED", "Invalid or expired OTP."),
      { status: 401 },
    );
  }

  const db = getDb();
  const existingUsers = await db
    .select({
      id: users.id,
      phone: users.phone,
      fullName: users.fullName,
      role: users.role,
    })
    .from(users)
    .where(eq(users.phone, phone))
    .limit(1);

  let record = existingUsers[0];

  if (!record) {
    const [inserted] = await db
      .insert(users)
      .values({
        phone,
        fullName: fullName ?? null,
        role: "player",
      })
      .returning({
        id: users.id,
        phone: users.phone,
        fullName: users.fullName,
        role: users.role,
      });
    record = inserted;
  } else if (fullName && !record.fullName) {
    const [updated] = await db
      .update(users)
      .set({
        fullName,
        updatedAt: new Date(),
      })
      .where(eq(users.id, record.id))
      .returning({
        id: users.id,
        phone: users.phone,
        fullName: users.fullName,
        role: users.role,
      });
    if (updated) {
      record = updated;
    }
  }

  if (!record) {
    return NextResponse.json(
      createErrorEnvelope("INTERNAL_ERROR", "Unable to persist user record."),
      { status: 500 },
    );
  }

  const role = userRoleSchema.parse(record.role);
  const userDto = userDtoSchema.parse({
    id: record.id,
    phone: record.phone,
    fullName: record.fullName,
    role,
  });

  const token = await signSessionToken({
    userId: userDto.id,
    phone: userDto.phone,
    role: userDto.role,
  });

  const response = NextResponse.json(
    {
      success: true,
      user: userDto,
    },
    { status: 200 },
  );

  response.cookies.set(SESSION_COOKIE_NAME, token, buildSessionCookieOptions());
  return response;
}
