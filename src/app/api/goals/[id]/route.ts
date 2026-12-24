import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, unauthorized } from '@/lib/auth';

// GET single goal
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const { id } = await params;
    const goal = await db.goal.findFirst({
      where: { id, ledgerId: auth.lid },
    });

    if (!goal) {
      return NextResponse.json({ error: 'Goal not found' }, { status: 404 });
    }

    return NextResponse.json(goal);
  } catch (error) {
    console.error('Error fetching goal:', error);
    return NextResponse.json({ error: 'Failed to fetch goal' }, { status: 500 });
  }
}

// PUT update goal (for deposits and withdrawals)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const { id } = await params;
    const body = await request.json();
    const { name, target, current, deposit, withdraw } = body;

    const existing = await db.goal.findFirst({
      where: { id, ledgerId: auth.lid },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Goal not found' }, { status: 404 });
    }

    const updateData: { name?: string; target?: number; current?: number } = {};

    if (name !== undefined) {
      const nextName = String(name).trim();
      if (!nextName) {
        return NextResponse.json({ error: 'Goal name cannot be empty' }, { status: 400 });
      }
      updateData.name = nextName;
    }
    if (target !== undefined) {
      const nextTarget = parseFloat(target);
      if (!Number.isFinite(nextTarget) || nextTarget <= 0) {
        return NextResponse.json({ error: 'Target must be a positive number' }, { status: 400 });
      }
      updateData.target = nextTarget;
    }
    if (current !== undefined) {
      const nextCurrent = parseFloat(current);
      if (!Number.isFinite(nextCurrent) || nextCurrent < 0) {
        return NextResponse.json({ error: 'Current amount cannot be negative' }, { status: 400 });
      }
      updateData.current = nextCurrent;
    }
    if (deposit !== undefined) {
      const depositAmount = parseFloat(deposit);
      if (!Number.isFinite(depositAmount) || depositAmount <= 0) {
        return NextResponse.json({ error: 'Deposit must be a positive number' }, { status: 400 });
      }
      // Add funds to savings
      updateData.current = existing.current + depositAmount;
    }
    if (withdraw !== undefined) {
      const withdrawAmount = parseFloat(withdraw);
      if (!Number.isFinite(withdrawAmount) || withdrawAmount <= 0) {
        return NextResponse.json({ error: 'Withdrawal must be a positive number' }, { status: 400 });
      }
      // Withdraw funds from savings (cannot go below 0)
      updateData.current = Math.max(0, existing.current - withdrawAmount);
    }

    const goal = await db.goal.update({
      where: { id: existing.id },
      data: updateData,
    });

    return NextResponse.json(goal);
  } catch (error) {
    console.error('Error updating goal:', error);
    return NextResponse.json({ error: 'Failed to update goal' }, { status: 500 });
  }
}

// DELETE goal
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const { id } = await params;

    const existing = await db.goal.findFirst({
      where: { id, ledgerId: auth.lid },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Goal not found' }, { status: 404 });
    }

    await db.goal.delete({ where: { id: existing.id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting goal:', error);
    return NextResponse.json({ error: 'Failed to delete goal' }, { status: 500 });
  }
}
