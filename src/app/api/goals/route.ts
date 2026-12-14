import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, unauthorized } from '@/lib/auth';

// GET all goals for the active ledger
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const goals = await db.goal.findMany({
      where: { ledgerId: auth.lid },
      orderBy: { createdAt: 'asc' },
    });
    return NextResponse.json(goals);
  } catch (error) {
    console.error('Error fetching goals:', error);
    return NextResponse.json({ error: 'Failed to fetch goals' }, { status: 500 });
  }
}

// POST create a new goal
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const body = await request.json();
    const { name, target } = body;

    if (!name || !target) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    const goal = await db.goal.create({
      data: {
        ledgerId: auth.lid,
        name,
        target: parseFloat(target),
        current: 0,
      },
    });

    return NextResponse.json(goal, { status: 201 });
  } catch (error) {
    console.error('Error creating goal:', error);
    return NextResponse.json({ error: 'Failed to create goal' }, { status: 500 });
  }
}
