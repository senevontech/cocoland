/**
 * The player's Senevon account (games.senevon.in). CocoLand has no sign-up of its own:
 *
 *  - "Sign in with Senevon" goes to Senevon's /connect/cocoland, which signs the player in or
 *    up there and sends them back here with a one-time #senevon_code (valid 60 s, single use).
 *  - The code is swapped for a session through Senevon's `game-signin` Edge Function.
 *  - The session is then kept in this site's storage like any Supabase session.
 *
 * Same flow as Senevon's other partner games (see 7games: integrations/droiddoom).
 */
import { GAME_ID, SENEVON_URL, SUPABASE_ANON_KEY, SUPABASE_URL, getSupabase, hasStoredSession, isOnlineConfigured } from './supabase';

export interface AccountState {
  /** Still checking for a session / swapping a sign-in code */
  loading: boolean;
  signedIn: boolean;
  userId: string | null;
  /** Senevon display name, when the player has set one */
  name: string | null;
}

type Listener = (s: AccountState) => void;

let state: AccountState = { loading: isOnlineConfigured, signedIn: false, userId: null, name: null };
const listeners = new Set<Listener>();

function set(next: Partial<AccountState>): void {
  state = { ...state, ...next };
  for (const l of listeners) l(state);
}

export const account = {
  get state(): AccountState {
    return state;
  },
  onChange(l: Listener): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Go to Senevon to sign in or create an account; comes back here signed in. */
  signIn(): void {
    window.location.assign(`${SENEVON_URL}/connect/${GAME_ID}`);
  },
  async signOut(): Promise<void> {
    const sb = await getSupabase();
    await sb.auth.signOut();
  },
};

/** Read and remove a one-time sign-in code from the address bar. */
function takeCode(): string | null {
  const m = /[#&]senevon_code=([0-9a-f]{64})/.exec(window.location.hash);
  if (!m) return null;
  history.replaceState(null, '', window.location.pathname + window.location.search);
  return m[1];
}

async function useCode(code: string): Promise<void> {
  const sb = await getSupabase();
  const res = await fetch(`${SUPABASE_URL}/functions/v1/game-signin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON_KEY },
    body: JSON.stringify({ code }),
  }).then((r) => r.json() as Promise<{ token_hash?: string }>);
  if (res?.token_hash) await sb.auth.verifyOtp({ token_hash: res.token_hash, type: 'email' });
}

async function loadProfileName(userId: string): Promise<string | null> {
  const sb = await getSupabase();
  const { data } = await sb.from('profiles').select('display_name').eq('id', userId).maybeSingle();
  const name = (data as { display_name?: unknown } | null)?.display_name;
  return typeof name === 'string' && name.trim() ? name.trim().slice(0, 16) : null;
}

/** Start-up: swap an incoming code, restore a stored session, then follow sign-in changes. */
export async function initAccount(): Promise<void> {
  if (!isOnlineConfigured) return;
  const code = takeCode();
  if (!code && !hasStoredSession()) {
    set({ loading: false });
    return;
  }
  try {
    const sb = await getSupabase();
    if (code) await useCode(code).catch(() => {});
    const apply = async (userId: string | null) => {
      if (!userId) return set({ loading: false, signedIn: false, userId: null, name: null });
      set({ loading: false, signedIn: true, userId });
      const name = await loadProfileName(userId).catch(() => null);
      if (state.userId === userId) set({ name });
    };
    const { data } = await sb.auth.getSession();
    await apply(data.session?.user.id ?? null);
    sb.auth.onAuthStateChange((_event, session) => {
      const id = session?.user.id ?? null;
      if (id !== state.userId) void apply(id);
    });
  } catch {
    set({ loading: false });
  }
}
