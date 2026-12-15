import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';

// Session-scoped API responses must never be stored by any HTTP cache: a
// cached copy could serve one account's data to another user on a shared
// device, or resurrect a session after logout.
export function middleware(request: NextRequest) {
  const response = NextResponse.next();
  if (request.nextUrl.pathname.startsWith('/api/')) {
    response.headers.set('Cache-Control', 'no-store');
  }
  return response;
}

export const config = {
  matcher: ['/api/:path*'],
};
