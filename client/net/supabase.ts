/**
 * Senevon's Supabase project: accounts (shared with games.senevon.in) and Realtime, which
 * carries online matches. The anon key is public by design; never put the service-role key here.
 *
 * supabase-js is loaded on demand so offline players never download it.
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export const SUPABASE_URL = (import.meta.env.VITE_SUPABASE_URL as string | undefined) ?? '';
export const SUPABASE_ANON_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) ?? '';
export const SENEVON_URL = ((import.meta.env.VITE_SENEVON_URL as string | undefined) || 'https://games.senevon.in').replace(/\/$/, '');
/** This game's id in Senevon's catalog (used by /connect/:id and the sign-in codes) */
export const GAME_ID = 'cocoland';
/** Same storage key as Senevon's other partner games */
export const AUTH_STORAGE_KEY = 'senevon-auth';

export const isOnlineConfigured = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

let clientPromise: Promise<SupabaseClient> | null = null;

export function getSupabase(): Promise<SupabaseClient> {
  if (!isOnlineConfigured) return Promise.reject(new Error('Online play is not configured.'));
  clientPromise ??= import('@supabase/supabase-js').then(({ createClient }) =>
    createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: { persistSession: true, autoRefreshToken: true, storageKey: AUTH_STORAGE_KEY, detectSessionInUrl: false },
      // the host broadcasts ~10 snapshots/s plus lobby traffic; the default cap is 10/s
      realtime: { params: { eventsPerSecond: 40 } },
    })
  );
  return clientPromise;
}

/** A stored session exists, so the client is worth loading at startup. */
export function hasStoredSession(): boolean {
  try {
    return !!localStorage.getItem(AUTH_STORAGE_KEY);
  } catch {
    return false;
  }
}
