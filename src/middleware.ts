import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Session-scoped API responses must never be stored by any HTTP cache: a
// cached copy could serve one account's data to another user on a shared
// device, or resurrect a session after logout.
export function middleware(request: NextRequest) {
  const response = NextResponse.next();
  if (request.nextUrl.pathname.startsWith('/api/')) {
    response.headers.set('Cache-Control', 'no-store');
    // TEMPORARY diagnosis: which proxy headers reach the app on this host.
    response.headers.set('x-debug-xff', request.headers.get('x-forwarded-for') ?? 'MISSING');
    response.headers.set('x-debug-vff', request.headers.get('x-vercel-forwarded-for') ?? 'MISSING');
    response.headers.set('x-debug-realip', request.headers.get('x-real-ip') ?? 'MISSING');
  }
  return response;
}

export const config = {
  matcher: ['/api/:path*'],
};
