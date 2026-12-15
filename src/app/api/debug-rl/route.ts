import { NextResponse } from 'next/server';
import { rateLimit } from '@/lib/rate-limit';

// TEMPORARY diagnostic: probe the rate limiter on this deployment.
export async function GET() {
  try {
    const r1 = await rateLimit('diag:probe', 3, 600);
    return NextResponse.json({ r1 });
  } catch (e) {
    return NextResponse.json({ thrown: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
