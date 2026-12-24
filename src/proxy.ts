import { NextResponse, type NextRequest } from 'next/server'

/**
 * Page security headers. Sign-in, permissions and rate limits are enforced by the SecuredPD API (securedpd-api);
 * /api/* is passed through to it untouched (src/app/api/[...path]).
 */
export function proxy(request: NextRequest) {
  const res = NextResponse.next()
  // Only the phone app may be framed, and only by our own pages (the workstation simulator embeds it).
  res.headers.set('X-Frame-Options', request.nextUrl.pathname === '/app' ? 'SAMEORIGIN' : 'DENY')
  return res
}

export const config = {
  matcher: ['/((?!api/|_next/|favicon.ico).*)'],
}
