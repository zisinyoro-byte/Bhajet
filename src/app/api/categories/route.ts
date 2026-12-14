import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { Prisma } from '@prisma/client';
import { requireAuth, unauthorized } from '@/lib/auth';

// GET all categories for the active ledger or filter by type
export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const { searchParams } = new URL(request.url);
    const type = searchParams.get('type');

    const where: Prisma.CategoryWhereInput = { ledgerId: auth.lid };
    if (type) {
      where.type = type;
    }

    const categories = await db.category.findMany({
      where,
      orderBy: { name: 'asc' },
    });

    return NextResponse.json(categories);
  } catch (error) {
    console.error('Error fetching categories:', error);
    return NextResponse.json({ error: 'Failed to fetch categories' }, { status: 500 });
  }
}

// POST create a new category
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const body = await request.json();
    const { name, type, icon } = body;

    if (!name || !type) {
      return NextResponse.json({ error: 'Name and type are required' }, { status: 400 });
    }

    if (type !== 'income' && type !== 'expense') {
      return NextResponse.json({ error: 'Invalid category type' }, { status: 400 });
    }

    // Check if category already exists in this ledger
    const existing = await db.category.findFirst({
      where: { ledgerId: auth.lid, name, type },
    });

    if (existing) {
      return NextResponse.json({ error: 'Category already exists' }, { status: 409 });
    }

    const category = await db.category.create({
      data: {
        ledgerId: auth.lid,
        name,
        type,
        icon: icon || '📄',
      },
    });

    return NextResponse.json(category, { status: 201 });
  } catch (error) {
    console.error('Error creating category:', error);
    return NextResponse.json({ error: 'Failed to create category' }, { status: 500 });
  }
}
