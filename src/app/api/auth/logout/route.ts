import { NextRequest, NextResponse } from 'next/server';
import { clearSession } from '@/lib/auth';

export async function POST(_request: NextRequest) {
  const res = NextResponse.json({ success: true });
  return clearSession(res);
}
