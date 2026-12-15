import { SignJWT, jwtVerify } from 'jose';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import { db } from '@/lib/db';
import { ensureDb } from '@/lib/migrate';

/**
 * Session auth for Bhajet: JWT in an httpOnly cookie + bcrypt password hashes.
 *
 * The JWT payload carries the user id and the id of the ledger the user is
 * currently working in (their personal ledger or a household ledger). Every
 * API route calls requireAuth() which verifies the token AND that the user is
 * still a member of that ledger, returning the effective scoping ids used by
 * every Prisma query.
 */

export const SESSION_COOKIE = 'bhajet_session';
const SESSION_MAX_AGE = 60 * 60 * 24 * 30; // 30 days (seconds)

export interface SessionPayload {
  uid: string;
  email: string;
  name: string;
  lid: string; // active ledger id
}

function getSecret(): Uint8Array {
  // Prefer an explicit AUTH_SECRET. Fall back to a value derived from the
  // database URL so deployments work without extra configuration; it is
  // stable across serverless instances and never leaves the server.
  const raw = process.env.AUTH_SECRET
    || `bhajet-session::${process.env.DATABASE_URL || 'local-dev'}`;
  if (!process.env.AUTH_SECRET) {
    // Deriving the signing key from the database URL is safe as long as the
    // URL stays secret, but a dedicated random secret is strictly better:
    // set AUTH_SECRET in the hosting dashboard (one-time, no code change).
    warnMissingAuthSecret();
  }
  return new TextEncoder().encode(
    crypto.createHash('sha256').update(raw).digest('hex')
  );
}

let warnedMissingSecret = false;
function warnMissingAuthSecret() {
  if (warnedMissingSecret) return;
  warnedMissingSecret = true;
  console.warn('[auth] AUTH_SECRET is not set — the session key is derived from DATABASE_URL. Set a dedicated random AUTH_SECRET for defense in depth.');
}

export async function hashPassword(password: string): Promise<string> {
  return bcrypt.hash(password, 12);
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  return bcrypt.compare(password, hash);
}

export async function signSession(payload: SessionPayload): Promise<string> {
  return new SignJWT({ ...payload })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_MAX_AGE}s`)
    .sign(getSecret());
}

export function sessionCookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: SESSION_MAX_AGE,
    path: '/',
  };
}

export function attachSession(res: NextResponse, payload: SessionPayload, token?: string): NextResponse {
  const finalToken = token ?? '';
  res.cookies.set(SESSION_COOKIE, finalToken, sessionCookieOptions());
  return res;
}

export function clearSession(res: NextResponse): NextResponse {
  res.cookies.set(SESSION_COOKIE, '', { ...sessionCookieOptions(), maxAge: 0 });
  return res;
}

async function readSession(request: NextRequest): Promise<SessionPayload | null> {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, getSecret());
    if (typeof payload.uid !== 'string' || typeof payload.lid !== 'string') return null;
    return {
      uid: payload.uid,
      lid: payload.lid,
      email: String(payload.email || ''),
      name: String(payload.name || ''),
    };
  } catch {
    return null;
  }
}

/**
 * Authenticate a request. Returns null (caller responds 401) when there is no
 * valid session. When the session is valid, re-checks ledger membership; if
 * the active ledger is stale (e.g. removed from a household) it falls back to
 * the user's first membership so queries never escape the user's ledgers.
 */
export async function requireAuth(request: NextRequest): Promise<{
  uid: string;
  email: string;
  name: string;
  lid: string;
  role: string;
} | null> {
  await ensureDb();
  const session = await readSession(request);
  if (!session) return null;

  const membership = await db.ledgerMember.findUnique({
    where: { ledgerId_userId: { ledgerId: session.lid, userId: session.uid } },
  });

  if (membership) {
    return { ...session, role: membership.role };
  }

  const fallback = await db.ledgerMember.findFirst({
    where: { userId: session.uid },
    orderBy: { joinedAt: 'asc' },
  });
  if (!fallback) return null;

  return { ...session, lid: fallback.ledgerId, role: fallback.role };
}

export function unauthorized(): NextResponse {
  return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
}

export function forbidden(): NextResponse {
  return NextResponse.json({ error: 'You do not have access to this ledger' }, { status: 403 });
}

/** Default categories seeded into every new ledger. */
export const DEFAULT_CATEGORIES = [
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

export async function seedDefaultCategories(ledgerId: string): Promise<void> {
  const existing = await db.category.count({ where: { ledgerId } });
  if (existing > 0) return;
  await db.category.createMany({
    data: DEFAULT_CATEGORIES.map((c) => ({ ...c, ledgerId })),
  });
}

/** Create a user with a personal ledger, membership, settings and defaults. */
export async function createUserWithPersonalLedger(
  email: string,
  name: string,
  passwordHash: string | null
) {
  const user = await db.user.create({
    data: { email, name, passwordHash },
  });
  const ledger = await db.ledger.create({
    data: { name: 'Personal', type: 'personal', ownerId: user.id },
  });
  await db.ledgerMember.create({
    data: { ledgerId: ledger.id, userId: user.id, role: 'owner' },
  });
  await db.settings.create({
    data: { userId: user.id },
  });
  await seedDefaultCategories(ledger.id);
  return { user, ledger };
}

export function generateInviteCode(): string {
  // 16 hex chars = 64 bits of entropy. With the join endpoint rate-limited,
  // guessing a valid code is practically impossible (the old 8-char / 32-bit
  // codes were brute-forceable in principle).
  return crypto.randomBytes(8).toString('hex').toUpperCase();
}
