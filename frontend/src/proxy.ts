import { NextResponse, type NextRequest } from "next/server";

/**
 * Admin routes only. An optimistic check: without the admin portal's own session cookie (the site's does not count)
 * there is nothing to authorize, so go straight to the admin sign-in with the requested page as `next`. The real checks are the server guard in
 * app/admin/(portal)/layout.tsx and the role check on every admin API endpoint.
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  const headers = new Headers(request.headers);
  headers.set("x-conexus-path", pathname + search);
  if (pathname !== "/admin/login" && !request.cookies.has("conexus_staff")) {
    const url = new URL("/admin/login", request.url);
    if (pathname !== "/admin") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ["/admin", "/admin/:path*"] };
