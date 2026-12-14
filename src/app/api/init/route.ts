import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, unauthorized, seedDefaultCategories } from '@/lib/auth';

// POST initialize default data for the signed-in user's active ledger.
// Safe to call repeatedly: it only seeds what is missing.
async function initialize(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    // Ensure settings exist for this user
    const existingSettings = await db.settings.findFirst({ where: { userId: auth.uid } });
    if (!existingSettings) {
      await db.settings.create({ data: { userId: auth.uid } });
    }

    // Seed default categories for the active ledger if it has none
    const categoryCount = await db.category.count({ where: { ledgerId: auth.lid } });
    if (categoryCount === 0) {
      await seedDefaultCategories(auth.lid);
    }

    return NextResponse.json({ success: true, message: 'Initialized successfully' });
  } catch (error) {
    console.error('Error initializing data:', error);
    return NextResponse.json({ error: 'Failed to initialize data' }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  return initialize(request);
}

export async function GET(request: NextRequest) {
  return initialize(request);
}
