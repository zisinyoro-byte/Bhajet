import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ensureDb } from '@/lib/migrate';
import {
  hashPassword, signSession, SESSION_COOKIE, sessionCookieOptions,
  createUserWithPersonalLedger, DEFAULT_CATEGORIES,
} from '@/lib/auth';
import { guard } from '@/lib/rate-limit';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: NextRequest) {
  try {
    // Account-creation spam protection: 6 registrations per IP per 10
    // minutes (local dev and the e2e suite are exempt).
    const limited = await guard(request, 'register', 6, 600);
    if (limited) return limited;

    await ensureDb();
    const body = await request.json();
    const email = String(body.email || '').trim().toLowerCase();
    const password = String(body.password || '');
    const name = String(body.name || '').trim() || email.split('@')[0];

    if (!EMAIL_RE.test(email)) {
      return NextResponse.json({ error: 'Please enter a valid email address' }, { status: 400 });
    }
    if (password.length < 8) {
      return NextResponse.json({ error: 'Password must be at least 8 characters' }, { status: 400 });
    }

    const passwordHash = await hashPassword(password);

    // Claim the legacy single-user account (created automatically during the
    // migration to own pre-existing data). The first registered account takes
    // it over and inherits all existing records.
    const legacy = await db.user.findFirst({ where: { passwordHash: null } });

    if (legacy) {
      const emailTaken = await db.user.findUnique({ where: { email } });
      if (emailTaken && emailTaken.id !== legacy.id) {
        return NextResponse.json({ error: 'An account with this email already exists' }, { status: 409 });
      }

      const user = await db.user.update({
        where: { id: legacy.id },
        data: { email, name, passwordHash },
      });

      const membership = await db.ledgerMember.findFirst({
        where: { userId: user.id },
        orderBy: { joinedAt: 'asc' },
      });

      if (!membership) {
        // Legacy account without a ledger (should not happen after migration).
        const ledger = await db.ledger.create({
          data: { name: 'Personal', type: 'personal', ownerId: user.id },
        });
        await db.ledgerMember.create({
          data: { ledgerId: ledger.id, userId: user.id, role: 'owner' },
        });
        await db.settings.upsert({
          where: { userId: user.id },
          update: {},
          create: { userId: user.id },
        });
        const { seedDefaultCategories } = await import('@/lib/auth');
        await seedDefaultCategories(ledger.id);
      }

      const ledgers = await db.ledgerMember.findMany({
        where: { userId: user.id },
        include: { ledger: true },
        orderBy: { joinedAt: 'asc' },
      });
      const lid = ledgers[0]?.ledgerId;

      if (!lid) {
        return NextResponse.json({ error: 'Registration failed to set up a ledger' }, { status: 500 });
      }

      const token = await signSession({ uid: user.id, email, name, lid });
      const res = NextResponse.json({
        user: { id: user.id, email, name },
        activeLedgerId: lid,
        ledgers: ledgers.map((m) => ({
          id: m.ledgerId,
          name: m.ledger.name,
          type: m.ledger.type,
          role: m.role,
          inviteCode: m.role === 'owner' ? m.ledger.inviteCode : null,
        })),
        defaultsSeeded: DEFAULT_CATEGORIES.length > 0,
      });
      res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
      return res;
    }

    const existing = await db.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json({ error: 'An account with this email already exists. Please sign in.' }, { status: 409 });
    }

    const { user, ledger } = await createUserWithPersonalLedger(email, name, passwordHash);

    const token = await signSession({ uid: user.id, email, name, lid: ledger.id });
    const res = NextResponse.json({
      user: { id: user.id, email, name },
      activeLedgerId: ledger.id,
      ledgers: [{
        id: ledger.id,
        name: ledger.name,
        type: ledger.type,
        role: 'owner',
        inviteCode: null,
      }],
    });
    res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    return res;
  } catch (error) {
    console.error('Registration error:', error);
    return NextResponse.json({ error: 'Registration failed' }, { status: 500 });
  }
}
