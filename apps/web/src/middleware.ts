import { NextResponse, type NextRequest } from "next/server";
import { createErrorEnvelope } from "@playos/validators";
import { authorizeRouteAccess, isPublicRoute } from "@/lib/auth/rbac";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth/session";

export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (isPublicRoute(pathname)) {
    return NextResponse.next();
  }

  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value ?? null;
  const session = token ? await verifySessionToken(token) : null;
  const decision = authorizeRouteAccess(pathname, session);

  if (!decision.allowed) {
    if (pathname.startsWith("/api/")) {
      return NextResponse.json(
        createErrorEnvelope(decision.code, decision.message),
        { status: decision.status },
      );
    }

    if (decision.status === 401) {
      const loginUrl = new URL("/login", request.url);
      loginUrl.searchParams.set("next", pathname);
      return NextResponse.redirect(loginUrl);
    }

    return NextResponse.json(
      createErrorEnvelope(decision.code, decision.message),
      { status: 403 },
    );
  }

  if (session) {
    const requestHeaders = new Headers(request.headers);
    requestHeaders.set("x-playos-user-id", session.userId);
    requestHeaders.set("x-playos-user-phone", session.phone);
    requestHeaders.set("x-playos-user-role", session.role);
    return NextResponse.next({
      request: {
        headers: requestHeaders,
      },
    });
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/dashboard/:path*",
    "/api/venue-os/:path*",
    "/api/bookings/:path*",
  ],
};
