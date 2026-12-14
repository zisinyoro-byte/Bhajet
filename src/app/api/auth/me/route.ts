import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, unauthorized } from '@/lib/auth';

// GET current session: user identity, memberships and the active ledger.
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  const memberships = await db.ledgerMember.findMany({
    where: { userId: auth.uid },
    include: { ledger: { include: { members: { include: { user: true } } } } },
    orderBy: { joinedAt: 'asc' },
  });

  return NextResponse.json({
    user: { id: auth.uid, email: auth.email, name: auth.name },
    activeLedgerId: auth.lid,
    role: auth.role,
    ledgers: memberships.map((m) => ({
      id: m.ledgerId,
      name: m.ledger.name,
      type: m.ledger.type,
      role: m.role,
      inviteCode: m.role === 'owner' ? m.ledger.inviteCode : null,
      members: m.ledger.members.map((lm) => ({
        name: lm.user.name,
        email: lm.user.email,
        role: lm.role,
      })),
    })),
  });
}
