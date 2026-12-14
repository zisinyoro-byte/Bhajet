import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { requireAuth, unauthorized } from '@/lib/auth';
import { ensureDb } from '@/lib/migrate';

// Authenticated diagnostics + seeding for the signed-in user.
// The old version leaked table counts publicly; everything here is now scoped
// to the caller's own data.

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    const hasDbUrl = !!process.env.DATABASE_URL;
    const hasDirectUrl = !!process.env.DIRECT_DATABASE_URL;

    try {
      const [settingsCount, categoryCount, transactionCount] = await Promise.all([
        db.settings.count({ where: { userId: auth.uid } }),
        db.category.count({ where: { ledgerId: auth.lid } }),
        db.transaction.count({ where: { ledgerId: auth.lid } }),
      ]);

      return NextResponse.json({
        status: 'connected',
        message: 'Database connected successfully!',
        yourData: {
          settings: settingsCount,
          categories: categoryCount,
          transactions: transactionCount,
        },
        envCheck: {
          DATABASE_URL: hasDbUrl ? 'Set' : 'NOT SET',
          DIRECT_DATABASE_URL: hasDirectUrl ? 'Set' : 'NOT SET',
        },
      });
    } catch (dbError) {
      return NextResponse.json({
        status: 'connection_failed',
        message: dbError instanceof Error ? dbError.message : 'Database query failed',
        hint: 'Database tables may not exist. Run db:push or call POST /api/setup',
      }, { status: 500 });
    }
  } catch (error) {
    return NextResponse.json({
      status: 'error',
      message: error instanceof Error ? error.message : 'Unknown error',
    }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth) return unauthorized();

  try {
    await ensureDb();

    // Ensure settings exist for this user
    let settings = await db.settings.findFirst({ where: { userId: auth.uid } });
    if (!settings) {
      settings = await db.settings.create({
        data: {
          userId: auth.uid,
          currency: 'USD',
          theme: 'light',
        },
      });
    }

    // Seed default categories for the active ledger if it has none
    const existingCategories = await db.category.count({ where: { ledgerId: auth.lid } });
    let categoriesCreated = 0;

    if (existingCategories === 0) {
      const defaultCategories = [
        { name: 'Salary', type: 'income', icon: '💰' },
        { name: 'Investment', type: 'income', icon: '📈' },
        { name: 'Other Income', type: 'income', icon: '💵' },
        { name: 'Food', type: 'expense', icon: '🍔' },
        { name: 'Transport', type: 'expense', icon: '🚗' },
        { name: 'Shopping', type: 'expense', icon: '🛍️' },
        { name: 'Housing', type: 'expense', icon: '🏠' },
        { name: 'Health', type: 'expense', icon: '🏥' },
        { name: 'Entertainment', type: 'expense', icon: '🎬' },
        { name: 'Utilities', type: 'expense', icon: '💡' },
        { name: 'Education', type: 'expense', icon: '📚' },
        { name: 'Other', type: 'expense', icon: '📄' },
      ];

      for (const cat of defaultCategories) {
        await db.category.create({ data: { ...cat, ledgerId: auth.lid } });
        categoriesCreated++;
      }
    }

    return NextResponse.json({
      status: 'success',
      message: 'Database initialized successfully!',
      categoriesCreated,
    });
  } catch (error) {
    console.error('Setup error:', error);
    return NextResponse.json({
      status: 'error',
      message: error instanceof Error ? error.message : 'Unknown error',
      hint: 'Make sure DATABASE_URL and DIRECT_DATABASE_URL are set in Vercel environment variables, then redeploy.',
    }, { status: 500 });
  }
}
