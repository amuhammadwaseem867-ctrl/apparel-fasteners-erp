import { NextResponse } from "next/server";

/*
 * Cross-site request check for the API (D-094). A browser sends Origin and
 * Sec-Fetch-Site with every POST, PUT, PATCH and DELETE; one that comes from
 * another site is refused before it reaches a route, so a page elsewhere
 * cannot make a signed-in user's browser change anything in the ERP. The
 * session cookie is SameSite=Lax as well; this is the second lock.
 * Reading (GET, HEAD) is not changed, and a request with no Origin (a
 * script on the owner's PC, a server) still needs a valid session.
 */

const SAFE = new Set(["GET", "HEAD", "OPTIONS"]);

function sameOrigin(request, origin) {
  try {
    const from = new URL(origin);
    const host = request.headers.get("x-forwarded-host") ?? request.headers.get("host") ?? request.nextUrl.host;
    return from.host === host;
  } catch {
    return false;
  }
}

export function proxy(request) {
  if (SAFE.has(request.method)) return NextResponse.next();
  const site = request.headers.get("sec-fetch-site");
  const origin = request.headers.get("origin");
  const crossSite = site === "cross-site" || (origin !== null && origin !== "null" && !sameOrigin(request, origin)) || origin === "null";
  if (crossSite) {
    return NextResponse.json(
      { success: false, error: { code: "CROSS_SITE_REQUEST", message: "Requests from other sites are not accepted." } },
      { status: 403 },
    );
  }
  return NextResponse.next();
}

export const config = {
  matcher: "/api/:path*",
};
