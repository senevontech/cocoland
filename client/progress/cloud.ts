/**
 * Progress on the Senevon account (Supabase, tables in 7games: supabase/cocoland.sql).
 *
 *  - cocoland_profiles: one row per player holding the whole profile (JSON). On sign-in the
 *    account copy and this device's copy are merged (nothing is ever lost: highest XP and stats,
 *    fastest times, best medals, every codex entry), then saved back. Changes are saved a few
 *    seconds after they happen.
 *  - cocoland_daily: one Daily Lake score per player per day, kept by the server's
 *    cocoland_submit_daily() which only ever keeps the faster time.
 *
 * Signed out, progress stays on this device and the Daily Lake leaderboard is read-only.
 */
import type { PlayerRanking } from '@shared/types';
import { account } from '../net/account';
import { getSupabase, isOnlineConfigured } from '../net/supabase';
import { MEDAL_RANK } from './content';
import { normalise, progress, type Profile, type Stats } from './profile';

/** Merge two copies of a profile without losing anything either one has */
export function mergeProfiles(a: Profile, b: Profile): Profile {
  const newer = a.updatedAt >= b.updatedAt ? a : b;
  const out = normalise(newer);
  out.xp = Math.max(a.xp, b.xp);
  for (const k of Object.keys(out.stats) as Array<keyof Stats>) out.stats[k] = Math.max(a.stats[k] ?? 0, b.stats[k] ?? 0);
  out.best = { ...a.best };
  for (const [k, v] of Object.entries(b.best)) out.best[k] = k in out.best ? Math.min(out.best[k], v) : v;
  out.medals = { ...a.medals };
  for (const [k, v] of Object.entries(b.medals)) if (!out.medals[k] || MEDAL_RANK[v] > MEDAL_RANK[out.medals[k]]) out.medals[k] = v;
  out.codex = { ...a.codex };
  for (const [k, v] of Object.entries(b.codex)) out.codex[k] = (out.codex[k] ?? 0) | v;
  out.lastPlayed = a.lastPlayed > b.lastPlayed ? a.lastPlayed : b.lastPlayed;
  if (a.weekly.week === b.weekly.week) out.weekly = { ...newer.weekly, done: [...new Set([...a.weekly.done, ...b.weekly.done])] };
  else out.weekly = a.weekly.week > b.weekly.week ? a.weekly : b.weekly;
  out.updatedAt = Math.max(a.updatedAt, b.updatedAt);
  return out;
}

let syncedUser: string | null = null;
let pushTimer = 0;
let pulling = false;

async function pull(userId: string): Promise<void> {
  pulling = true;
  try {
    const sb = await getSupabase();
    const { data } = await sb.from('cocoland_profiles').select('data').eq('user_id', userId).maybeSingle();
    const remote = data ? normalise((data as { data: unknown }).data) : null;
    if (remote) progress.replace(mergeProfiles(progress.profile, remote));
  } catch {
    /* offline / table missing: keep playing on this device's copy */
  } finally {
    pulling = false;
  }
  await push(userId);
}

async function push(userId: string): Promise<void> {
  if (syncedUser !== userId) return;
  try {
    const sb = await getSupabase();
    await sb.from('cocoland_profiles').upsert({ user_id: userId, data: progress.profile, updated_at: new Date().toISOString() });
  } catch {
    /* try again on the next change */
  }
}

/** Start syncing progress with the Senevon account (call once at start-up). */
export function initCloudSync(): void {
  if (!isOnlineConfigured) return;
  account.onChange((s) => {
    const id = s.signedIn ? s.userId : null;
    if (id === syncedUser) return;
    syncedUser = id;
    if (id) void pull(id);
  });
  progress.onChange(() => {
    if (!syncedUser || pulling) return;
    window.clearTimeout(pushTimer);
    const id = syncedUser;
    pushTimer = window.setTimeout(() => void push(id), 2500);
  });
}

// --- Daily Lake ------------------------------------------------------------------

export interface DailyRow {
  name: string;
  timeMs: number;
  relics: number;
  me: boolean;
}

/** Same seed for everyone on a given day */
export function dailySeed(day: string): number {
  let h = 2166136261;
  for (const c of day) h = Math.imul(h ^ c.charCodeAt(0), 16777619) >>> 0;
  return 10000 + (h % 890000);
}

export async function submitDaily(day: string, rankings: PlayerRanking[], localId: string | null): Promise<void> {
  const me = rankings.find((r) => r.id === localId);
  if (!me || me.finishTime === null || !account.state.signedIn) return;
  try {
    const sb = await getSupabase();
    await sb.rpc('cocoland_submit_daily', {
      p_day: day,
      p_time_ms: Math.round(me.finishTime * 1000),
      p_relics: me.relics,
      p_bounty: me.bounty,
      p_name: (account.state.name ?? me.name).slice(0, 24),
    });
  } catch {
    /* the personal best is still kept on this device */
  }
}

export async function fetchDailyBoard(day: string, limit = 10): Promise<DailyRow[]> {
  if (!isOnlineConfigured) return [];
  try {
    const sb = await getSupabase();
    const { data } = await sb
      .from('cocoland_daily')
      .select('user_id, name, time_ms, relics')
      .eq('day', day)
      .order('time_ms', { ascending: true })
      .limit(limit);
    const me = account.state.userId;
    return ((data ?? []) as Array<{ user_id: string; name: string; time_ms: number; relics: number }>).map((r) => ({
      name: r.name,
      timeMs: r.time_ms,
      relics: r.relics,
      me: r.user_id === me,
    }));
  } catch {
    return [];
  }
}
