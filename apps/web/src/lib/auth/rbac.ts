import { NextResponse } from "next/server";
import { createErrorEnvelope, type SessionPayload, type UserRole } from "@playos/validators";
import { SESSION_COOKIE_NAME, verifySessionToken } from "./session";

const PUBLIC_EXACT_PATHS = new Set(["/", "/login", "/api/webhooks/razorpay"]);

const PUBLIC_PREFIXES = [
  "/v/",
  "/api/public/",
  "/api/auth/",
  "/api/internal/",
  "/_next/",
  "/images/",
];

const STAFF_ALLOWED_VENUE_OS_API_PATTERNS = [
  /^\/api\/venue-os\/venues\/[^/]+\/grid$/,
  /^\/api\/venue-os\/walk-ins$/,
  /^\/api\/venue-os\/check-in$/,
];

const STAFF_ALLOWED_DASHBOARD_PATHS = new Set([
  "/dashboard",
  "/dashboard/grid",
  "/dashboard/check-in",
]);

export function isPublicRoute(pathname: string): boolean {
  if (PUBLIC_EXACT_PATHS.has(pathname) || pathname === "/favicon.ico") {
    return true;
  }
  return PUBLIC_PREFIXES.some((prefix) => pathname.startsWith(prefix));
}

export function isStaffAllowedVenueOsApi(pathname: string): boolean {
  return STAFF_ALLOWED_VENUE_OS_API_PATTERNS.some((pattern) =>
    pattern.test(pathname),
  );
}

export function isStaffAllowedDashboardPage(pathname: string): boolean {
  return STAFF_ALLOWED_DASHBOARD_PATHS.has(pathname);
}

export type RouteAuthResult =
  | { allowed: true }
  | {
      allowed: false;
      status: 401 | 403;
      code: "UNAUTHORIZED" | "FORBIDDEN";
      message: string;
    };

/**
 * Evaluates RBAC access for any Next.js page or API route across all 4 roles:
 * `player`, `venue_staff`, `venue_owner`, and `admin`.
 */
export function authorizeRouteAccess(
  pathname: string,
  session: SessionPayload | null,
): RouteAuthResult {
  if (isPublicRoute(pathname)) {
    return { allowed: true };
  }

  const isVenueOsApi = pathname.startsWith("/api/venue-os");
  const isDashboard = pathname === "/dashboard" || pathname.startsWith("/dashboard/");
  const isProtectedApi =
    pathname.startsWith("/api/bookings") || isVenueOsApi;

  if (!isVenueOsApi && !isDashboard && !isProtectedApi) {
    return { allowed: true };
  }

  if (!session) {
    return {
      allowed: false,
      status: 401,
      code: "UNAUTHORIZED",
      message: "Authentication required.",
    };
  }

  if (pathname.startsWith("/api/bookings")) {
    return { allowed: true };
  }

  if (session.role === "player") {
    return {
      allowed: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Venue OS access requires venue staff, owner, or admin role.",
    };
  }

  if (session.role === "venue_owner" || session.role === "admin") {
    return { allowed: true };
  }

  if (session.role === "venue_staff") {
    if (isVenueOsApi && isStaffAllowedVenueOsApi(pathname)) {
      return { allowed: true };
    }
    if (isDashboard && isStaffAllowedDashboardPage(pathname)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      status: 403,
      code: "FORBIDDEN",
      message:
        "Venue staff may only access assigned desk grid, walk-in, and check-in operations.",
    };
  }

  return {
    allowed: false,
    status: 403,
    code: "FORBIDDEN",
    message: "Insufficient permissions.",
  };
}

export function parseCookieValue(
  cookieHeader: string | null,
  cookieName: string,
): string | null {
  if (!cookieHeader) {
    return null;
  }
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex === -1) continue;
    const key = pair.slice(0, eqIndex).trim();
    if (key === cookieName) {
      return decodeURIComponent(pair.slice(eqIndex + 1).trim());
    }
  }
  return null;
}

export async function getSessionFromRequest(
  request: Request,
): Promise<SessionPayload | null> {
  const token = parseCookieValue(
    request.headers.get("cookie"),
    SESSION_COOKIE_NAME,
  );
  if (!token) {
    return null;
  }
  return verifySessionToken(token);
}

export async function requireApiSession(
  request: Request,
  options?: { allowedRoles?: readonly UserRole[] },
): Promise<
  | { ok: true; session: SessionPayload }
  | { ok: false; response: NextResponse }
> {
  const session = await getSessionFromRequest(request);
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json(
        createErrorEnvelope("UNAUTHORIZED", "Authentication required."),
        { status: 401 },
      ),
    };
  }

  if (options?.allowedRoles && !options.allowedRoles.includes(session.role)) {
    return {
      ok: false,
      response: NextResponse.json(
        createErrorEnvelope(
          "FORBIDDEN",
          "You do not have permission to perform this action.",
        ),
        { status: 403 },
      ),
    };
  }

  return { ok: true, session };
}

/**
 * Verifies per-venue ownership / staff assignment on a loaded venue row.
 */
export function authorizeVenueRecord(
  session: SessionPayload,
  venue: { id: string; ownerId: string },
  options?: {
    allowStaff?: boolean;
    assignedStaffVenueIds?: readonly string[];
  },
):
  | { allowed: true }
  | { allowed: false; status: 403; code: "FORBIDDEN"; message: string } {
  if (session.role === "admin") {
    return { allowed: true };
  }

  if (session.role === "venue_owner") {
    if (venue.ownerId === session.userId) {
      return { allowed: true };
    }
    return {
      allowed: false,
      status: 403,
      code: "FORBIDDEN",
      message: "You do not own this venue.",
    };
  }

  if (session.role === "venue_staff" && options?.allowStaff) {
    const assigned = options.assignedStaffVenueIds ?? [];
    if (venue.ownerId === session.userId || assigned.includes(venue.id)) {
      return { allowed: true };
    }
    return {
      allowed: false,
      status: 403,
      code: "FORBIDDEN",
      message: "Staff member is not assigned to this venue.",
    };
  }

  return {
    allowed: false,
    status: 403,
    code: "FORBIDDEN",
    message: "Insufficient venue permissions.",
  };
}
