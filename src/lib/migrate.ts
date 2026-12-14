import { db } from '@/lib/db';
import crypto from 'crypto';

/**
 * Idempotent lazy migration.
 *
 * The production database was created by `prisma db push` for the previous
 * single-user schema. Instead of requiring a manual migration step on deploy,
 * this module upgrades the database in place, the first time any API route
 * touches the database:
 *   1. Creates User / Ledger / LedgerMember tables.
 *   2. Adds ledgerId / userId ownership columns to existing tables.
 *   3. Backfills all existing rows to a "legacy owner" user + personal ledger,
 *      so the current single user keeps every record they already have.
 *   4. Swaps unique constraints to the new per-ledger/per-user composites.
 *
 * Every statement is idempotent and individually guarded, so concurrent
 * serverless instances and repeat runs are safe. The first user to register
 * claims the legacy account and thereby inherits all existing data.
 */

const LEGACY_EMAIL = 'legacy-owner@local';
// Deterministic ids for the legacy ledger + membership: concurrent serverless
// instances racing the migration insert rows with the SAME id, so the primary
// key collision keeps exactly one row instead of duplicating them (random ids
// previously produced two "Personal" ledgers under the legacy owner).
const LEGACY_LEDGER_ID = 'legacy-personal-ledger';
const LEGACY_MEMBER_ID = 'legacy-personal-membership';

let migrationPromise: Promise<void> | null = null;

export function ensureDb(): Promise<void> {
  if (!migrationPromise) {
    migrationPromise = runMigration().catch((err) => {
      // Allow a later request to retry after a transient failure.
      migrationPromise = null;
      throw err;
    });
  }
  return migrationPromise;
}

function id(): string {
  return crypto.randomBytes(12).toString('hex');
}

async function exec(label: string, sql: string): Promise<void> {
  try {
    await db.$executeRawUnsafe(sql);
  } catch (err) {
    // "duplicate" style races between concurrent instances are harmless.
    console.warn(`[migrate] ${label} skipped:`, err instanceof Error ? err.message : err);
  }
}

async function scalar(sql: string): Promise<string | null> {
  const rows = await db.$queryRawUnsafe<Array<Record<string, unknown>>>(sql);
  if (!rows || rows.length === 0) return null;
  const first = Object.values(rows[0])[0];
  return first === undefined || first === null ? null : String(first);
}

async function runMigration(): Promise<void> {
  console.log('[migrate] ensuring multi-user schema...');

  // Captured BEFORE creating the auth tables below: whether the User table
  // already existed from a previous run/deployment.
  const userTableExisted = (await scalar(`SELECT to_regclass('"User"')::text`)) !== null;

  // 1. New auth tables -------------------------------------------------------
  await exec('create User table', `
    CREATE TABLE IF NOT EXISTS "User" (
      "id" TEXT PRIMARY KEY,
      "email" TEXT NOT NULL,
      "name" TEXT NOT NULL DEFAULT '',
      "passwordHash" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
  await exec('User email unique', `CREATE UNIQUE INDEX IF NOT EXISTS "User_email_key" ON "User"("email")`);

  await exec('create Ledger table', `
    CREATE TABLE IF NOT EXISTS "Ledger" (
      "id" TEXT PRIMARY KEY,
      "name" TEXT NOT NULL,
      "type" TEXT NOT NULL DEFAULT 'personal',
      "ownerId" TEXT NOT NULL,
      "inviteCode" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
  await exec('Ledger inviteCode unique', `CREATE UNIQUE INDEX IF NOT EXISTS "Ledger_inviteCode_key" ON "Ledger"("inviteCode")`);
  await exec('Ledger ownerId index', `CREATE INDEX IF NOT EXISTS "Ledger_ownerId_idx" ON "Ledger"("ownerId")`);

  await exec('create LedgerMember table', `
    CREATE TABLE IF NOT EXISTS "LedgerMember" (
      "id" TEXT PRIMARY KEY,
      "ledgerId" TEXT NOT NULL,
      "userId" TEXT NOT NULL,
      "role" TEXT NOT NULL DEFAULT 'member',
      "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`);
  await exec('LedgerMember unique', `CREATE UNIQUE INDEX IF NOT EXISTS "LedgerMember_ledgerId_userId_key" ON "LedgerMember"("ledgerId", "userId")`);
  await exec('LedgerMember userId index', `CREATE INDEX IF NOT EXISTS "LedgerMember_userId_idx" ON "LedgerMember"("userId")`);

  // 2. Ownership columns -----------------------------------------------------
  const ledgerTables = ['Transaction', 'Category', 'Budget', 'Goal', 'Recurring', 'Loan', 'CategoryLearning'];
  const userTables = ['Settings', 'Challenge', 'Achievement'];

  for (const t of ledgerTables) {
    await exec(`${t}.ledgerId add`, `ALTER TABLE "${t}" ADD COLUMN IF NOT EXISTS "ledgerId" TEXT`);
  }
  for (const t of userTables) {
    await exec(`${t}.userId add`, `ALTER TABLE "${t}" ADD COLUMN IF NOT EXISTS "userId" TEXT`);
  }

  // 3. Legacy owner + personal ledger + backfill ------------------------------
  // Skipped entirely when the legacy owner was already claimed by a
  // registered user (its email changed): re-creating it would only produce
  // duplicate "Personal" ledgers on every boot - and, with the deterministic
  // ids below, a hard primary-key collision that aborts the migration.
  const legacyUserExists = await scalar(`SELECT "id" FROM "User" WHERE "email" = '${LEGACY_EMAIL}' LIMIT 1`);
  const legacyClaimed = userTableExisted && !legacyUserExists;

  if (!legacyClaimed) {
    const legacyId = await scalar(`SELECT "id" FROM "User" WHERE "email" = '${LEGACY_EMAIL}' LIMIT 1`)
      ?? await (async () => {
        await exec('legacy user insert', `
          INSERT INTO "User" ("id", "email", "name", "passwordHash")
          SELECT '${id()}', '${LEGACY_EMAIL}', 'Owner', NULL
          WHERE NOT EXISTS (SELECT 1 FROM "User" WHERE "email" = '${LEGACY_EMAIL}')`);
        return scalar(`SELECT "id" FROM "User" WHERE "email" = '${LEGACY_EMAIL}' LIMIT 1`);
      })();

    if (!legacyId) throw new Error('[migrate] could not establish legacy owner user');

    const legacyLedgerId = await scalar(`SELECT "id" FROM "Ledger" WHERE "ownerId" = '${legacyId}' AND "type" = 'personal' LIMIT 1`)
      ?? await (async () => {
        await exec('legacy ledger insert', `
          INSERT INTO "Ledger" ("id", "name", "type", "ownerId")
          SELECT '${LEGACY_LEDGER_ID}', 'Personal', 'personal', '${legacyId}'
          WHERE NOT EXISTS (SELECT 1 FROM "Ledger" WHERE "ownerId" = '${legacyId}' AND "type" = 'personal')`);
        return scalar(`SELECT "id" FROM "Ledger" WHERE "ownerId" = '${legacyId}' AND "type" = 'personal' LIMIT 1`);
      })();

    if (!legacyLedgerId) throw new Error('[migrate] could not establish legacy personal ledger');

    // Membership for the legacy owner (registering later adopts this ledger)
    await exec('legacy membership insert', `
      INSERT INTO "LedgerMember" ("id", "ledgerId", "userId", "role")
      SELECT '${LEGACY_MEMBER_ID}', '${legacyLedgerId}', '${legacyId}', 'owner'
      WHERE NOT EXISTS (
        SELECT 1 FROM "LedgerMember"
        WHERE "ledgerId" = '${legacyLedgerId}' AND "userId" = '${legacyId}'
      )`);

    for (const t of ledgerTables) {
      await exec(`${t} backfill`, `UPDATE "${t}" SET "ledgerId" = '${legacyLedgerId}' WHERE "ledgerId" IS NULL`);
    }
    for (const t of userTables) {
      await exec(`${t} backfill`, `UPDATE "${t}" SET "userId" = '${legacyId}' WHERE "userId" IS NULL`);
    }
  }

  // 4. NOT NULL now that every row has an owner -------------------------------
  for (const t of ledgerTables) {
    await exec(`${t}.ledgerId notnull`, `ALTER TABLE "${t}" ALTER COLUMN "ledgerId" SET NOT NULL`);
  }
  for (const t of userTables) {
    await exec(`${t}.userId notnull`, `ALTER TABLE "${t}" ALTER COLUMN "userId" SET NOT NULL`);
  }

  // 5. Unique constraint swaps to per-ledger / per-user composites ------------
  // Old constraints were created by prisma db push (constraint + backing index).
  await exec('drop Category unique', `ALTER TABLE "Category" DROP CONSTRAINT IF EXISTS "Category_name_type_key"`);
  await exec('drop Category unique idx', `DROP INDEX IF EXISTS "Category_name_type_key"`);
  await exec('Category unique', `CREATE UNIQUE INDEX IF NOT EXISTS "Category_ledgerId_name_type_key" ON "Category"("ledgerId", "name", "type")`);

  await exec('drop Budget unique', `ALTER TABLE "Budget" DROP CONSTRAINT IF EXISTS "Budget_category_period_key"`);
  await exec('drop Budget unique idx', `DROP INDEX IF EXISTS "Budget_category_period_key"`);
  await exec('Budget unique', `CREATE UNIQUE INDEX IF NOT EXISTS "Budget_ledgerId_category_period_key" ON "Budget"("ledgerId", "category", "period")`);

  await exec('drop Achievement unique', `ALTER TABLE "Achievement" DROP CONSTRAINT IF EXISTS "Achievement_type_name_key"`);
  await exec('drop Achievement unique idx', `DROP INDEX IF EXISTS "Achievement_type_name_key"`);
  await exec('Achievement unique', `CREATE UNIQUE INDEX IF NOT EXISTS "Achievement_userId_type_name_key" ON "Achievement"("userId", "type", "name")`);

  await exec('drop CategoryLearning unique', `ALTER TABLE "CategoryLearning" DROP CONSTRAINT IF EXISTS "CategoryLearning_category_keyword_key"`);
  await exec('drop CategoryLearning unique idx', `DROP INDEX IF EXISTS "CategoryLearning_category_keyword_key"`);
  await exec('CategoryLearning unique', `CREATE UNIQUE INDEX IF NOT EXISTS "CategoryLearning_ledgerId_category_keyword_key" ON "CategoryLearning"("ledgerId", "category", "keyword")`);

  // Settings.userId unique (may fail harmlessly if historical duplicate rows exist)
  await exec('Settings userId unique', `CREATE UNIQUE INDEX IF NOT EXISTS "Settings_userId_key" ON "Settings"("userId")`);

  // 6. Query-performance indexes ---------------------------------------------
  const idx: Array<[string, string]> = [
    ['Transaction_ledgerId_idx', 'CREATE INDEX IF NOT EXISTS "Transaction_ledgerId_idx" ON "Transaction"("ledgerId")'],
    ['Category_ledgerId_idx', 'CREATE INDEX IF NOT EXISTS "Category_ledgerId_idx" ON "Category"("ledgerId")'],
    ['Budget_ledgerId_idx', 'CREATE INDEX IF NOT EXISTS "Budget_ledgerId_idx" ON "Budget"("ledgerId")'],
    ['Goal_ledgerId_idx', 'CREATE INDEX IF NOT EXISTS "Goal_ledgerId_idx" ON "Goal"("ledgerId")'],
    ['Recurring_ledgerId_idx', 'CREATE INDEX IF NOT EXISTS "Recurring_ledgerId_idx" ON "Recurring"("ledgerId")'],
    ['Loan_ledgerId_idx', 'CREATE INDEX IF NOT EXISTS "Loan_ledgerId_idx" ON "Loan"("ledgerId")'],
    ['CategoryLearning_ledgerId_idx', 'CREATE INDEX IF NOT EXISTS "CategoryLearning_ledgerId_idx" ON "CategoryLearning"("ledgerId")'],
    ['Challenge_userId_idx', 'CREATE INDEX IF NOT EXISTS "Challenge_userId_idx" ON "Challenge"("userId")'],
    ['Achievement_userId_idx', 'CREATE INDEX IF NOT EXISTS "Achievement_userId_idx" ON "Achievement"("userId")'],
  ];
  for (const [name, sql] of idx) {
    await exec(name, sql);
  }

  console.log('[migrate] multi-user schema ready');
}
