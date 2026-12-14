import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';
import { requireAuth, unauthorized } from '@/lib/auth';

// GET all budgets for the active ledger, optionally filtered by period/category
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const { searchParams } = new URL(request.url);
    const period = searchParams.get('period'); // Period key like "2024-P3"
    const category = searchParams.get('category');

    const where: Prisma.BudgetWhereInput = { ledgerId: auth.lid };

    if (period) {
      where.period = period;
    }

    if (category) {
      where.category = category;
    }

    const budgets = await db.budget.findMany({
      where,
      orderBy: [{ category: 'asc' }],
    });

    return NextResponse.json(budgets);
  } catch (error) {
    console.error('Error fetching budgets:', error);
    return NextResponse.json({ error: 'Failed to fetch budgets' }, { status: 500 });
  }
}

// POST create or update a budget
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const body = await request.json();
    const { category, period, limit } = body;

    if (!category || !period || !limit) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    // Validate period format
    if (!period.match(/^\d{4}-P\d{1,2}$/)) {
      return NextResponse.json({ error: 'Invalid period format. Use format like "2024-P3"' }, { status: 400 });
    }

    // Upsert: create or update if exists (scoped to the active ledger)
    const existing = await db.budget.findFirst({
      where: { ledgerId: auth.lid, category, period },
    });

    const budget = existing
      ? await db.budget.update({
          where: { id: existing.id },
          data: { limit: parseFloat(limit) },
        })
      : await db.budget.create({
          data: {
            ledgerId: auth.lid,
            category,
            period,
            limit: parseFloat(limit),
          },
        });

    return NextResponse.json(budget, { status: 201 });
  } catch (error) {
    console.error('Error creating/updating budget:', error);
    return NextResponse.json({ error: 'Failed to create/update budget' }, { status: 500 });
  }
}
