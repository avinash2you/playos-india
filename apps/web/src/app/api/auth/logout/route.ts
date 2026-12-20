import { NextResponse } from "next/server";
import {
  SESSION_COOKIE_NAME,
  buildLogoutCookieOptions,
} from "@/lib/auth/session";

export async function POST() {
  const response = NextResponse.json({ success: true }, { status: 200 });
  response.cookies.set(SESSION_COOKIE_NAME, "", buildLogoutCookieOptions());
  return response;
}
