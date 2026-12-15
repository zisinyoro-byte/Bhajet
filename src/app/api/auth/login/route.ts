import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ensureDb } from '@/lib/migrate';
import {
  verifyPassword, signSession, SESSION_COOKIE, sessionCookieOptions,
} from '@/lib/auth';
import { guard } from '@/lib/rate-limit';

export async function POST(request: NextRequest) {
  try {
    // Brute-force protection: 8 attempts per IP per 10 minutes (local dev
    // and the e2e suite are exempt — they have no proxy-set client IP).
    const limited = await guard(request, 'login', 8, 600);
    if (limited) return limited;

    await ensureDb();
    const body = await request.json();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');

    if (!email || !password) {
      return NextResponse.json({ error: 'Email and password are required' }, { status: 400 });
    }

    const user = await db.user.findUnique({ where: { email } });
    if (!user || !user.passwordHash) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
    }

    const valid = await verifyPassword(password, user.passwordHash);
    if (!valid) {
      return NextResponse.json({ error: 'Invalid email or password' }, { status: 401 });
    }

    const membership = await db.ledgerMember.findFirst({
      where: { userId: user.id },
      orderBy: { joinedAt: 'asc' },
    });

    if (!membership) {
      return NextResponse.json({ error: 'Account has no ledger. Please contact support.' }, { status: 500 });
    }

    const ledgers = await db.ledgerMember.findMany({
      where: { userId: user.id },
      include: { ledger: true },
      orderBy: { joinedAt: 'asc' },
    });

    const token = await signSession({
      uid: user.id,
      email: user.email,
      name: user.name,
      lid: membership.ledgerId,
    });

    const res = NextResponse.json({
      user: { id: user.id, email: user.email, name: user.name },
      activeLedgerId: membership.ledgerId,
      ledgers: ledgers.map((m) => ({
        id: m.ledgerId,
        name: m.ledger.name,
        type: m.ledger.type,
        role: m.role,
        inviteCode: m.role === 'owner' ? m.ledger.inviteCode : null,
      })),
    });
    res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    return res;
  } catch (error) {
    console.error('Login error:', error);
    return NextResponse.json({ error: 'Login failed' }, { status: 500 });
  }
}
