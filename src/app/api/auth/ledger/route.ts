import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import {
  requireAuth, unauthorized, signSession, SESSION_COOKIE, sessionCookieOptions,
  seedDefaultCategories, generateInviteCode,
} from '@/lib/auth';
import { guard } from '@/lib/rate-limit';

/**
 * Household ledger management:
 *   action: "create"  -> create a new household ledger (become owner)
 *           "join"    -> join an existing household by invite code
 *           "switch"  -> change the active ledger
 * Always returns a refreshed session cookie on success.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const body = await request.json();
    const action = String(body.action || '');

    if (action === 'create') {
      const name = String(body.name || '').trim();
      if (!name) {
        return NextResponse.json({ error: 'Household name is required' }, { status: 400 });
      }

      const ledger = await db.ledger.create({
        data: {
          name,
          type: 'household',
          ownerId: auth.uid,
          inviteCode: generateInviteCode(),
        },
      });
      await db.ledgerMember.create({
        data: { ledgerId: ledger.id, userId: auth.uid, role: 'owner' },
      });
      await seedDefaultCategories(ledger.id);

      const token = await signSession({ ...auth, lid: ledger.id });
      const res = NextResponse.json({ success: true, activeLedgerId: ledger.id });
      res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
      return res;
    }

    if (action === 'join') {
      // Invite-code guessing protection: 10 join attempts per user per 10
      // minutes (local dev and the e2e suite are exempt).
      const limited = await guard(request, `join:${auth.uid}`, 10, 600);
      if (limited) return limited;

      const code = String(body.code || '').trim().toUpperCase();
      if (!code) {
        return NextResponse.json({ error: 'Invite code is required' }, { status: 400 });
      }

      const ledger = await db.ledger.findUnique({ where: { inviteCode: code } });
      if (!ledger || ledger.type !== 'household') {
        return NextResponse.json({ error: 'Invalid invite code' }, { status: 404 });
      }

      await db.ledgerMember.upsert({
        where: { ledgerId_userId: { ledgerId: ledger.id, userId: auth.uid } },
        update: {},
        create: { ledgerId: ledger.id, userId: auth.uid, role: 'member' },
      });

      const token = await signSession({ ...auth, lid: ledger.id });
      const res = NextResponse.json({ success: true, activeLedgerId: ledger.id, ledgerName: ledger.name });
      res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
      return res;
    }

    if (action === 'switch') {
      const ledgerId = String(body.ledgerId || '');
      const membership = await db.ledgerMember.findUnique({
        where: { ledgerId_userId: { ledgerId, userId: auth.uid } },
        include: { ledger: true },
      });
      if (!membership) {
        return NextResponse.json({ error: 'You are not a member of that ledger' }, { status: 403 });
      }

      const token = await signSession({ ...auth, lid: ledgerId });
      const res = NextResponse.json({
        success: true,
        activeLedgerId: ledgerId,
        ledgerName: membership.ledger.name,
        ledgerType: membership.ledger.type,
      });
      res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
      return res;
    }

    return NextResponse.json({ error: 'Invalid action' }, { status: 400 });
  } catch (error) {
    console.error('Ledger action error:', error);
    return NextResponse.json({ error: 'Ledger action failed' }, { status: 500 });
  }
}
