import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SessionPayload } from "@playos/validators";
import {
  authorizeRouteAccess,
  authorizeVenueRecord,
  isPublicRoute,
} from "../rbac";
import { SESSION_COOKIE_NAME, signSessionToken } from "../session";
import { middleware } from "../../../middleware";

const TEST_SECRET = "test-rbac-middleware-secret-32-characters";

function makeSession(
  role: SessionPayload["role"],
  userId = "11111111-1111-4111-8111-111111111111",
): SessionPayload {
  return {
    userId,
    phone: "+919876543210",
    role,
    iat: 1_700_000_000,
    exp: 1_800_000_000,
  };
}

describe("RBAC route authorization & middleware", () => {
  const prevSecret = process.env.SESSION_SECRET;

  beforeAll(() => {
    process.env.SESSION_SECRET = TEST_SECRET;
  });

  afterAll(() => {
    if (prevSecret === undefined) {
      delete process.env.SESSION_SECRET;
    } else {
      process.env.SESSION_SECRET = prevSecret;
    }
  });

  it("treats public venue, auth, public config, and razorpay webhook routes as public", () => {
    expect(isPublicRoute("/v/gachibowli-smash-arena")).toBe(true);
    expect(isPublicRoute("/api/public/config")).toBe(true);
    expect(isPublicRoute("/api/public/venues/gachibowli-smash-arena")).toBe(true);
    expect(isPublicRoute("/api/auth/otp/send")).toBe(true);
    expect(isPublicRoute("/api/webhooks/razorpay")).toBe(true);

    expect(authorizeRouteAccess("/v/gachibowli-smash-arena", null)).toEqual({
      allowed: true,
    });
    expect(authorizeRouteAccess("/api/public/config", null)).toEqual({
      allowed: true,
    });
  });

  it("returns 401 for unauthenticated requests to /api/venue-os/* and redirects /dashboard/* to /login", async () => {
    const apiReq = new NextRequest("http://localhost/api/venue-os/venues");
    const apiRes = await middleware(apiReq);
    expect(apiRes.status).toBe(401);
    const body = await apiRes.json();
    expect(body.error.code).toBe("UNAUTHORIZED");

    const pageReq = new NextRequest("http://localhost/dashboard/grid");
    const pageRes = await middleware(pageReq);
    expect(pageRes.status).toBe(307);
    expect(pageRes.headers.get("location")).toContain("/login");
  });

  it("returns 403 for player on all /api/venue-os/* and /dashboard/* routes", async () => {
    const playerToken = await signSessionToken(
      {
        userId: "22222222-2222-4222-8222-222222222222",
        phone: "+919876543210",
        role: "player",
      },
      { secret: TEST_SECRET },
    );

    const req = new NextRequest("http://localhost/api/venue-os/venues/v1/grid", {
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${playerToken}`,
      },
    });
    const res = await middleware(req);
    expect(res.status).toBe(403);
    const body = await res.json();
    expect(body.error.code).toBe("FORBIDDEN");

    expect(
      authorizeRouteAccess("/dashboard/grid", makeSession("player")).allowed,
    ).toBe(false);
  });

  it("allows venue_staff on grid/walk-ins/check-in and returns 403 on pricing/courts/settlements", async () => {
    const staffToken = await signSessionToken(
      {
        userId: "33333333-3333-4333-8333-333333333333",
        phone: "+919876543211",
        role: "venue_staff",
      },
      { secret: TEST_SECRET },
    );

    const gridReq = new NextRequest("http://localhost/api/venue-os/venues/v1/grid", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${staffToken}` },
    });
    const gridRes = await middleware(gridReq);
    expect(gridRes.status).toBe(200);

    const checkInReq = new NextRequest("http://localhost/api/venue-os/check-in", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${staffToken}` },
    });
    expect((await middleware(checkInReq)).status).toBe(200);

    const walkInReq = new NextRequest("http://localhost/api/venue-os/walk-ins", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${staffToken}` },
    });
    expect((await middleware(walkInReq)).status).toBe(200);

    const pricingReq = new NextRequest(
      "http://localhost/api/venue-os/pricing-rules",
      {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${staffToken}` },
      },
    );
    expect((await middleware(pricingReq)).status).toBe(403);

    const settlementsReq = new NextRequest(
      "http://localhost/api/venue-os/venues/v1/settlements",
      {
        headers: { cookie: `${SESSION_COOKIE_NAME}=${staffToken}` },
      },
    );
    expect((await middleware(settlementsReq)).status).toBe(403);

    const venuesReq = new NextRequest("http://localhost/api/venue-os/venues", {
      headers: { cookie: `${SESSION_COOKIE_NAME}=${staffToken}` },
    });
    expect((await middleware(venuesReq)).status).toBe(403);
  });

  it("allows venue_owner and admin across all Venue OS routes and enforces per-venue ownership", () => {
    const ownerSession = makeSession(
      "venue_owner",
      "44444444-4444-4444-8444-444444444444",
    );
    const otherOwnerSession = makeSession(
      "venue_owner",
      "55555555-5555-4555-8555-555555555555",
    );
    const staffSession = makeSession(
      "venue_staff",
      "66666666-6666-4666-8666-666666666666",
    );
    const adminSession = makeSession(
      "admin",
      "77777777-7777-4777-8777-777777777777",
    );

    expect(
      authorizeRouteAccess("/api/venue-os/pricing-rules", ownerSession).allowed,
    ).toBe(true);
    expect(
      authorizeRouteAccess("/api/venue-os/venues/v1/settlements", adminSession)
        .allowed,
    ).toBe(true);

    const venue = {
      id: "aaaa1111-1111-4111-8111-111111111111",
      ownerId: ownerSession.userId,
    };

    expect(authorizeVenueRecord(ownerSession, venue).allowed).toBe(true);
    expect(authorizeVenueRecord(otherOwnerSession, venue).allowed).toBe(false);
    expect(authorizeVenueRecord(adminSession, venue).allowed).toBe(true);

    expect(
      authorizeVenueRecord(staffSession, venue, {
        allowStaff: true,
        assignedStaffVenueIds: [venue.id],
      }).allowed,
    ).toBe(true);
    expect(
      authorizeVenueRecord(staffSession, venue, {
        allowStaff: true,
        assignedStaffVenueIds: ["bbbb2222-2222-4222-8222-222222222222"],
      }).allowed,
    ).toBe(false);
  });
});
