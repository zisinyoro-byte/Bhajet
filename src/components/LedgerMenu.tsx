'use client';

import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';

interface LedgerInfo {
  id: string;
  name: string;
  type: string;
  role: string;
  inviteCode: string | null;
  members?: { name: string; email: string; role: string }[];
}

interface MeInfo {
  user: { id: string; email: string; name: string };
  activeLedgerId: string;
  ledgers: LedgerInfo[];
}

/**
 * Header menu for switching between the personal ledger and household
 * ledgers, creating a household, or joining one with an invite code.
 */
export function LedgerMenu({ onChanged }: { onChanged?: () => void }) {
  const queryClient = useQueryClient();
  const [open, setOpen] = useState(false);
  const [panel, setPanel] = useState<'none' | 'create' | 'join'>('none');
  const [householdName, setHouseholdName] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const { data: me } = useQuery<MeInfo>({
    queryKey: ['me'],
    queryFn: async () => {
      const res = await fetch('/api/auth/me');
      if (!res.ok) throw new Error('Not signed in');
      return res.json();
    },
  });

  if (!me) return null;

  const active = me.ledgers.find((l) => l.id === me.activeLedgerId);

  const act = async (action: string, payload: Record<string, string>) => {
    setError('');
    setBusy(true);
    try {
      const res = await fetch('/api/auth/ledger', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...payload }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(data.error || 'Action failed');
        return;
      }
      setPanel('none');
      setHouseholdName('');
      setInviteCode('');
      setOpen(false);
      await queryClient.invalidateQueries();
      onChanged?.();
    } catch {
      setError('Network error');
    } finally {
      setBusy(false);
    }
  };

  const copyInvite = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard unavailable (e.g. insecure context); show the code instead.
    }
  };

  return (
    <div className="relative">
      <button
        onClick={() => setOpen(!open)}
        className="flex items-center gap-1.5 bg-white/15 hover:bg-white/25 transition-colors px-2.5 py-1.5 rounded-full text-xs font-semibold max-w-[150px]"
        title="Switch ledger"
      >
        <span>{active?.type === 'household' ? '👨‍👩‍👧' : '👤'}</span>
        <span className="truncate">{active?.name || 'Ledger'}</span>
        <svg className="w-3 h-3 shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5">
          <polyline points="6,9 12,15 18,9" />
        </svg>
      </button>

      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute right-0 top-full mt-2 w-72 bg-card border rounded-2xl shadow-xl z-50 overflow-hidden">
            <div className="p-2">
              <div className="text-xs text-muted-foreground px-2 py-1">Your ledgers</div>
              {me.ledgers.map((l) => (
                <button
                  key={l.id}
                  onClick={() => act('switch', { ledgerId: l.id })}
                  disabled={busy || l.id === me.activeLedgerId}
                  className={`w-full flex items-center gap-2 px-2 py-2 rounded-xl text-sm ${
                    l.id === me.activeLedgerId
                      ? 'bg-blue-50 dark:bg-blue-950 text-blue-700 dark:text-blue-300 font-semibold'
                      : 'hover:bg-muted'
                  }`}
                >
                  <span>{l.type === 'household' ? '👨‍👩‍👧' : '👤'}</span>
                  <span className="flex-1 text-left truncate">
                    {l.name}
                    {l.type === 'household' && l.members ? (
                      <span className="block text-[10px] text-muted-foreground font-normal">
                        {l.members.length} member{l.members.length !== 1 ? 's' : ''}
                      </span>
                    ) : null}
                  </span>
                  {l.id === me.activeLedgerId && <span className="text-blue-600">✓</span>}
                </button>
              ))}

              {active?.inviteCode && (
                <button
                  onClick={() => copyInvite(active.inviteCode!)}
                  className="w-full flex items-center justify-between gap-2 px-2 py-2 mt-1 rounded-xl bg-muted text-xs"
                >
                  <span className="text-muted-foreground">Invite code:</span>
                  <span className="font-mono font-bold tracking-wider">{active.inviteCode}</span>
                  <span className="text-blue-600 font-semibold">{copied ? 'Copied!' : 'Copy'}</span>
                </button>
              )}

              {panel === 'none' && (
                <div className="flex gap-2 pt-2 mt-1 border-t">
                  <button
                    onClick={() => setPanel('create')}
                    className="flex-1 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold"
                  >
                    + New household
                  </button>
                  <button
                    onClick={() => setPanel('join')}
                    className="flex-1 py-2 rounded-xl bg-muted text-xs font-semibold border"
                  >
                    Join with code
                  </button>
                </div>
              )}

              {panel === 'create' && (
                <div className="space-y-2 pt-2 mt-1 border-t">
                  <input
                    type="text"
                    value={householdName}
                    onChange={(e) => setHouseholdName(e.target.value)}
                    placeholder="Household name (e.g. Family budget)"
                    className="w-full p-2.5 rounded-xl bg-muted border outline-none text-sm"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => act('create', { name: householdName })}
                      disabled={busy || !householdName.trim()}
                      className="flex-1 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Create
                    </button>
                    <button onClick={() => setPanel('none')} className="px-3 py-2 text-muted-foreground text-xs">
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {panel === 'join' && (
                <div className="space-y-2 pt-2 mt-1 border-t">
                  <input
                    type="text"
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                    placeholder="Invite code (e.g. A1B2C3D4)"
                    className="w-full p-2.5 rounded-xl bg-muted border outline-none text-sm font-mono tracking-wider"
                  />
                  <div className="flex gap-2">
                    <button
                      onClick={() => act('join', { code: inviteCode })}
                      disabled={busy || !inviteCode.trim()}
                      className="flex-1 py-2 rounded-xl bg-blue-600 text-white text-xs font-semibold disabled:opacity-50"
                    >
                      Join
                    </button>
                    <button onClick={() => setPanel('none')} className="px-3 py-2 text-muted-foreground text-xs">
                      Cancel
                    </button>
                  </div>
                </div>
              )}

              {error && <div className="text-xs text-red-600 px-2 py-2">{error}</div>}
            </div>

            <div className="bg-muted px-3 py-2 text-xs text-muted-foreground border-t">
              Signed in as {me.user.name || me.user.email}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
