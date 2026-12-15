import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { db } from '@/lib/db';

/**
 * Fixed-window rate limiting backed by Postgres, so the counter is shared
 * across all serverless instances (an in-memory map would reset on every
 * cold start and let attackers spread attempts across instances).
 *
 * The window and counter are updated atomically in a single statement, so
 * concurrent instances cannot race past the limit.
 *
 * The limiter FAILS OPEN: if the database is unavailable, requests are
 * allowed rather than locking every user out of the app.
 */

const WINDOW_TABLE_SQL = `
  CREATE TABLE IF NOT EXISTS "RateLimit" (
    "key" TEXT PRIMARY KEY,
    "count" INTEGER NOT NULL,
    "windowStart" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
  )`;

let tableReady: Promise<void> | null = null;

function ensureTable(): Promise<void> {
  if (!tableReady) {
    tableReady = (async () => {
      // Several serverless instances can run this CREATE TABLE on the very
      // first requests at the same time; IF NOT EXISTS protects the table
      // itself but Postgres can still raise a catalog race error, so retry.
      for (let attempt = 1; ; attempt++) {
        try {
          await db.$executeRawUnsafe(WINDOW_TABLE_SQL);
          return;
        } catch (err) {
          if (attempt >= 3) throw err;
          await new Promise((r) => setTimeout(r, 250 * attempt));
        }
      }
    })().catch((err) => {
      tableReady = null; // allow a later request to retry
      throw err;
    });
  }
  return tableReady;
}

export interface RateLimitResult {
  ok: boolean;
  remaining: number;
  retryAfterSec: number;
}

/**
 * Count one attempt for `key`. Returns ok=false once more than `max`
 * attempts happen inside `windowSec`; the row resets when the window
 * elapses.
 */
export async function rateLimit(key: string, max: number, windowSec: number): Promise<RateLimitResult> {
  const win = Math.max(1, Math.floor(windowSec));
  try {
    await ensureTable();
    const rows = await db.$queryRawUnsafe<Array<{ count: number; retryAfter: number }>>(
      `
      INSERT INTO "RateLimit" ("key", "count", "windowStart")
      VALUES ($1, 1, NOW())
      ON CONFLICT ("key") DO UPDATE SET
        "count" = CASE
          WHEN "RateLimit"."windowStart" < NOW() - (${win} * INTERVAL '1 second')
          THEN 1 ELSE "RateLimit"."count" + 1 END,
        "windowStart" = CASE
          WHEN "RateLimit"."windowStart" < NOW() - (${win} * INTERVAL '1 second')
          THEN NOW() ELSE "RateLimit"."windowStart" END
      RETURNING
        "count",
        GREATEST(1, EXTRACT(EPOCH FROM ("RateLimit"."windowStart" + (${win} * INTERVAL '1 second') - NOW())))::int AS "retryAfter"
      `,
      key,
    );
    const row = rows[0];
    const count = Number(row?.count ?? 1);
    const retryAfter = Math.max(1, Number(row?.retryAfter ?? win));
    return { ok: count <= max, remaining: Math.max(0, max - count), retryAfterSec: retryAfter };
  } catch (err) {
    console.warn('[rate-limit] failed open:', err instanceof Error ? err.message : err);
    return { ok: true, remaining: max, retryAfterSec: 0 };
  }
}

/**
 * Best-effort client IP. On Vercel the platform always sets
 * x-forwarded-for (client-supplied values are overwritten), so this is
 * trustworthy in production. A missing header means a direct local
 * connection (dev / tests).
 */
export function clientIp(request: NextRequest): string {
  const fwd = request.headers.get('x-forwarded-for');
  if (fwd) return fwd.split(',')[0].trim();
  return request.headers.get('x-real-ip') || 'unknown';
}

/**
 * Local/direct traffic (dev servers, the e2e suite) is never limited —
 * it has no proxy-set x-forwarded-for, which real attacker traffic on
 * Vercel always has.
 */
export function isLocalTraffic(ip: string): boolean {
  return (
    ip === 'unknown' ||
    ip === '127.0.0.1' ||
    ip === '::1' ||
    ip === '::ffff:127.0.0.1'
  );
}

/** Uniform 429 response with a Retry-After header. */
export function tooManyRequests(result: RateLimitResult): NextResponse {
  return NextResponse.json(
    { error: 'Too many attempts. Please try again later.' },
    { status: 429, headers: { 'Retry-After': String(result.retryAfterSec) } },
  );
}

/** Convenience wrapper: returns a 429 response when the limit is exceeded, else null. */
export async function guard(request: NextRequest, scope: string, max: number, windowSec: number): Promise<NextResponse | null> {
  const ip = clientIp(request);
  if (isLocalTraffic(ip)) return null;
  const result = await rateLimit(`${scope}:${ip}`, max, windowSec);
  return result.ok ? null : tooManyRequests(result);
}
