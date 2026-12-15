'use client';

import { useState } from 'react';

// Session payload returned by /api/auth/register and /api/auth/login.
interface AuthSession {
  user: { id: string; email: string; name: string };
  activeLedgerId: string;
  ledgers: {
    id: string;
    name: string;
    type: string;
    role: string;
    inviteCode: string | null;
  }[];
}

interface AuthGateProps {
  onAuthed: (session: AuthSession) => void;
}

/**
 * Sign-in / registration screen. Replaces the old device-PIN lock with real
 * accounts: the session is an httpOnly cookie, so the gate simply checks the
 * session endpoint. The first account registered on a fresh deployment takes
 * over the pre-migration data (legacy single-user dataset).
 */
export function AuthGate({ onAuthed }: AuthGateProps) {
  const [mode, setMode] = useState<'login' | 'register'>('login');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await fetch(`/api/auth/${mode}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(mode === 'register' ? { email, password, name } : { email, password }),
      });
      const data = (await res.json().catch(() => ({}))) as AuthSession & { error?: string };
      if (!res.ok) {
        setError(data.error || 'Something went wrong. Please try again.');
        return;
      }
      // Hand the fresh session straight to the app: writing it into the query
      // cache makes the switch immediate, without waiting for a refetch.
      onAuthed(data);
    } catch {
      setError('Network error. Please check your connection.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-background flex flex-col items-center justify-center p-6">
      <div className="w-full max-w-sm">
        {/* Brand header */}
        <div className="bg-gradient-to-br from-blue-600 to-blue-800 text-white p-8 rounded-3xl shadow-lg text-center mb-6">
          <div className="flex items-center justify-center gap-2 font-bold text-xl mb-1">
            <svg className="w-7 h-7" viewBox="0 0 24 24" fill="currentColor">
              <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm1.41 16.09V20h-2.67v-1.93c-1.71-.36-3.16-1.46-3.27-3.4h1.96c.1 1.05 1.18 1.91 2.53 1.91 1.29 0 2.13-.81 2.13-1.88 0-1.09-.75-1.72-2.89-2.24-2.05-.5-4.21-1.29-4.21-3.71 0-1.92 1.48-3.03 3.12-3.4V4h2.67v1.93c1.61.32 2.89 1.44 3.03 3.23h-1.97c-.1-.94-1.01-1.64-2.25-1.64-1.25 0-2.01.76-2.01 1.64 0 1.03.87 1.64 2.74 2.09 2.4.56 4.35 1.35 4.35 3.85 0 1.98-1.54 3.14-3.26 3.49z"/>
            </svg>
            Techmari Budget
          </div>
          <p className="text-sm opacity-80">
            {mode === 'login' ? 'Sign in to your account' : 'Create your account'}
          </p>
        </div>

        <div className="bg-card rounded-2xl p-5 border shadow-sm space-y-3">
          {mode === 'register' && (
            <div>
              <label className="text-xs text-muted-foreground mb-1 block">Name</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Your name"
                autoComplete="name"
                className="w-full p-3 rounded-xl bg-muted border outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          )}

          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Email</label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              className="w-full p-3 rounded-xl bg-muted border outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          <div>
            <label className="text-xs text-muted-foreground mb-1 block">Password</label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder={mode === 'register' ? 'At least 8 characters' : 'Your password'}
              autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
              className="w-full p-3 rounded-xl bg-muted border outline-none focus:ring-2 focus:ring-blue-500"
            />
          </div>

          {error && (
            <div className="text-sm text-red-600 bg-red-50 dark:bg-red-950 border border-red-200 dark:border-red-900 rounded-xl p-3">
              {error}
            </div>
          )}

          <button
            onClick={submit}
            disabled={busy || !email || !password}
            className="w-full bg-blue-600 text-white py-3 rounded-xl font-semibold disabled:opacity-50"
          >
            {busy ? 'Please wait...' : mode === 'login' ? 'Sign In' : 'Create Account'}
          </button>

          <button
            onClick={() => {
              setMode(mode === 'login' ? 'register' : 'login');
              setError('');
            }}
            className="w-full text-sm text-muted-foreground py-2"
          >
            {mode === 'login'
              ? "New here? Create an account"
              : 'Already have an account? Sign in'}
          </button>
        </div>

        {mode === 'register' && (
          <p className="text-xs text-muted-foreground text-center mt-4 px-2">
            Tip: the first account created takes over the app&apos;s existing data
            from before multi-user support. Household ledgers can be created or
            joined from the app afterwards.
          </p>
        )}
      </div>
    </div>
  );
}
