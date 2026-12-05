/**
 * The player's progress: XP / level (which unlocks weapons), lifetime stats, personal bests and
 * medals per course, the chosen weapon. Kept on this device, and synced to the Senevon account
 * when signed in (see progress/cloud.ts).
 */
import { unlockedWeapons, type WeaponId, weaponOf } from '@shared/weapons';

export type Medal = 'bronze' | 'silver' | 'gold';

export interface Stats {
  matches: number;
  finishes: number;
  wins: number;
  relics: number;
  bounty: number;
  takedowns: number;
  beasts: number;
  leviathans: number;
  creatures: number;
  wavesJumped: number;
  closeCalls: number;
}

export interface Profile {
  xp: number;
  weapon: WeaponId;
  stats: Stats;
  /** Best finish time (s) per "mapId:mode" */
  best: Record<string, number>;
  /** Best medal per map */
  medals: Record<string, Medal>;
  /** Date (YYYY-MM-DD) of the last match, for the first-match-of-the-day bonus */
  lastPlayed: string;
  /** Relic codex: per map, a bitmask of the relics ever collected there */
  codex: Record<string, number>;
  /** This week's challenges: stats at the start of the week, and the ones already completed */
  weekly: { week: string; base: Stats; done: string[] };
  /** Bumped on every change; the newer copy wins when syncing */
  updatedAt: number;
}

const KEY = 'cocoland-profile-v1';

export const emptyStats = (): Stats => ({
  matches: 0, finishes: 0, wins: 0, relics: 0, bounty: 0, takedowns: 0, beasts: 0, leviathans: 0, creatures: 0, wavesJumped: 0, closeCalls: 0,
});

function fresh(): Profile {
  return { xp: 0, weapon: 'harpoon', stats: emptyStats(), best: {}, medals: {}, lastPlayed: '', codex: {}, weekly: { week: '', base: emptyStats(), done: [] }, updatedAt: 0 };
}

/** Total XP needed to reach `level` (level 1 = 0 XP; each level asks 100 more than the last) */
export function xpForLevel(level: number): number {
  return (100 * (level - 1) * level) / 2;
}

export function levelOf(xp: number): number {
  let l = 1;
  while (xpForLevel(l + 1) <= xp) l++;
  return l;
}

type Listener = (p: Profile) => void;

let profile: Profile = load();
const listeners = new Set<Listener>();

function load(): Profile {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return fresh();
    return normalise(JSON.parse(raw));
  } catch {
    return fresh();
  }
}

/** Accept any stored / synced shape, filling gaps with defaults */
export function normalise(v: unknown): Profile {
  const p = fresh();
  if (!v || typeof v !== 'object') return p;
  const o = v as Partial<Profile>;
  p.xp = Math.max(0, Math.floor(Number(o.xp) || 0));
  p.weapon = weaponOf(o.weapon).id;
  p.stats = { ...emptyStats(), ...(o.stats ?? {}) };
  p.best = { ...(o.best ?? {}) };
  p.medals = { ...(o.medals ?? {}) };
  p.lastPlayed = typeof o.lastPlayed === 'string' ? o.lastPlayed : '';
  p.codex = { ...(o.codex ?? {}) };
  if (o.weekly && typeof o.weekly === 'object') {
    p.weekly = {
      week: String(o.weekly.week ?? ''),
      base: { ...emptyStats(), ...(o.weekly.base ?? {}) },
      done: Array.isArray(o.weekly.done) ? o.weekly.done.map(String) : [],
    };
  }
  p.updatedAt = Number(o.updatedAt) || 0;
  return p;
}

function save(): void {
  profile.updatedAt = Date.now();
  try {
    localStorage.setItem(KEY, JSON.stringify(profile));
  } catch {
    /* storage full / private mode: progress lives for this session */
  }
  for (const l of listeners) l(profile);
}

export const progress = {
  get profile(): Profile {
    return profile;
  },
  get level(): number {
    return levelOf(profile.xp);
  },
  onChange(l: Listener): () => void {
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** The weapon to take into a match: the chosen one if still unlocked, else the best unlocked */
  get weapon(): WeaponId {
    const open = unlockedWeapons(levelOf(profile.xp));
    return open.includes(profile.weapon) ? profile.weapon : open[open.length - 1];
  },
  setWeapon(w: WeaponId): void {
    if (!unlockedWeapons(levelOf(profile.xp)).includes(w)) return;
    profile.weapon = w;
    save();
  },
  /** Replace the whole profile (cloud sync pulled a newer copy) */
  replace(p: Profile): void {
    profile = normalise(p);
    try {
      localStorage.setItem(KEY, JSON.stringify(profile));
    } catch {
      /* ignore */
    }
    for (const l of listeners) l(profile);
  },
  update(mutate: (p: Profile) => void): void {
    mutate(profile);
    save();
  },
};
