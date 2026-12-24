import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, unauthorized } from '@/lib/auth';

// PUT update budget (category, period, limit)
export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const { id } = await params;
    const body = await request.json();
    const { category, period, limit } = body;

    const existing = await db.budget.findFirst({
      where: { id, ledgerId: auth.lid },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Budget not found' }, { status: 404 });
    }

    const nextCategory = category !== undefined ? String(category).trim() : existing.category;
    const nextPeriod = period !== undefined ? String(period).trim() : existing.period;
    if (!nextCategory || !nextPeriod) {
      return NextResponse.json({ error: 'Category and period are required' }, { status: 400 });
    }
    if (!nextPeriod.match(/^\d{4}-P\d{1,2}$/)) {
      return NextResponse.json({ error: 'Invalid period format. Use format like "2024-P3"' }, { status: 400 });
    }

    const nextLimit = limit !== undefined ? parseFloat(limit) : existing.limit;
    if (!Number.isFinite(nextLimit) || nextLimit <= 0) {
      return NextResponse.json({ error: 'Limit must be a positive number' }, { status: 400 });
    }

    // Budgets are unique per (ledger, category, period): renaming a budget
    // into a combo that already exists must fail with a clear message
    // instead of a Prisma unique-constraint crash.
    const clash = await db.budget.findFirst({
      where: {
        ledgerId: auth.lid,
        category: nextCategory,
        period: nextPeriod,
        id: { not: existing.id },
      },
    });
    if (clash) {
      return NextResponse.json(
        { error: 'A budget for this category already exists in that period' },
        { status: 409 },
      );
    }

    const budget = await db.budget.update({
      where: { id: existing.id },
      data: { category: nextCategory, period: nextPeriod, limit: nextLimit },
    });

    return NextResponse.json(budget);
  } catch (error) {
    console.error('Error updating budget:', error);
    return NextResponse.json({ error: 'Failed to update budget' }, { status: 500 });
  }
}

// DELETE budget
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const { id } = await params;

    const existing = await db.budget.findFirst({
      where: { id, ledgerId: auth.lid },
    });
    if (!existing) {
      return NextResponse.json({ error: 'Budget not found' }, { status: 404 });
    }

    await db.budget.delete({ where: { id: existing.id } });
    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Error deleting budget:', error);
    return NextResponse.json({ error: 'Failed to delete budget' }, { status: 500 });
  }
}
