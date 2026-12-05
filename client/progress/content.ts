/** Names, medals and weekly challenges: the content side of progression. */
import type { GameMode } from '@shared/types';
import type { Medal, Stats } from './profile';

/** Relic codex: five named relics per lake (Wild Archipelago and the Daily Lake share a set). */
export const RELIC_NAMES: Record<string, string[]> = {
  emerald_lagoon: ['The Mossy Idol', 'Lagoon Pearl', 'Reed Crown', 'Palm Heart', 'Sun Shell'],
  sunken_ruins: ['Drowned Seal', 'Pillar Key', 'Cracked Mask', 'Tide Tablet', 'Ruin Bell'],
  monster_rapids: ['Ferryman’s Coin', 'Rapid Tooth', 'Foam Lantern', 'River Charm', 'Leviathan Scale'],
  storm_reach: ['Gale Horn', 'Thunder Shard', 'Storm Compass', 'Rain Pendant', 'Wind Bone'],
  magma_caldera: ['Ember Heart', 'Obsidian Eye', 'Vent Flame', 'Ash Crown', 'Magma Pearl'],
  frostbite_fjord: ['Frost Rune', 'Glacier Tear', 'Ice Fang', 'Aurora Gem', 'Snowmark'],
  poolrooms: ['Wet Keycard', 'Tile 0', 'The Humming Bulb', 'Exit Sign', 'Drain Coin'],
  procedural: ['Wanderer’s Token', 'Tide-worn Map', 'Castaway Ring', 'Driftglass', 'Old Compass'],
};

export const CODEX_TOTAL = Object.values(RELIC_NAMES).reduce((n, list) => n + list.length, 0);

export function relicName(mapId: string, index: number): string {
  return (RELIC_NAMES[mapId] ?? RELIC_NAMES.procedural)[index] ?? `Relic ${index + 1}`;
}

export function codexCount(codex: Record<string, number>): number {
  let n = 0;
  for (const mask of Object.values(codex)) for (let m = mask; m; m &= m - 1) n++;
  return n;
}

/**
 * Medals: race modes by finish time (with relics, 90 s is a sharp run), Last Survivor by
 * survival time. Any finish earns bronze.
 */
export function medalFor(mode: GameMode, finishTime: number | null, survivalTime: number): Medal | null {
  if (mode === 'last_survivor') {
    if (survivalTime >= 120) return 'gold';
    if (survivalTime >= 90) return 'silver';
    if (survivalTime >= 60) return 'bronze';
    return null;
  }
  if (finishTime === null) return null;
  if (finishTime <= 95) return 'gold';
  if (finishTime <= 130) return 'silver';
  return 'bronze';
}

export const MEDAL_RANK: Record<Medal, number> = { bronze: 1, silver: 2, gold: 3 };

// --- Weekly challenges ----------------------------------------------------------

export interface ChallengeDef {
  id: string;
  text: string;
  stat: keyof Stats;
  target: number;
  xp: number;
}

const POOL: ChallengeDef[] = [
  { id: 'takedowns', text: 'Take down 3 giants', stat: 'takedowns', target: 3, xp: 150 },
  { id: 'waves', text: 'Jump 10 tidal waves', stat: 'wavesJumped', target: 10, xp: 150 },
  { id: 'relics', text: 'Collect 15 relics', stat: 'relics', target: 15, xp: 150 },
  { id: 'creatures', text: 'Catch 20 lake creatures', stat: 'creatures', target: 20, xp: 120 },
  { id: 'finishes', text: 'Finish 5 races', stat: 'finishes', target: 5, xp: 150 },
  { id: 'beast', text: 'Slay a legendary beast', stat: 'beasts', target: 1, xp: 200 },
  { id: 'leviathan', text: 'Help drive off the leviathan', stat: 'leviathans', target: 1, xp: 200 },
  { id: 'closecalls', text: 'Survive 15 close calls', stat: 'closeCalls', target: 15, xp: 120 },
  { id: 'wins', text: 'Win 2 matches', stat: 'wins', target: 2, xp: 200 },
  { id: 'bounty', text: 'Earn 500 bounty', stat: 'bounty', target: 500, xp: 150 },
];

/** ISO week id, e.g. "2026-W49": challenges rotate every Monday */
export function weekId(d = new Date()): string {
  const t = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
  const day = t.getUTCDay() || 7;
  t.setUTCDate(t.getUTCDate() + 4 - day);
  const year = t.getUTCFullYear();
  const week = Math.ceil(((t.getTime() - Date.UTC(year, 0, 1)) / 86400000 + 1) / 7);
  return `${year}-W${String(week).padStart(2, '0')}`;
}

/** This week's three challenges: the same for everyone */
export function weeklyChallenges(week = weekId()): ChallengeDef[] {
  let h = 0;
  for (const c of week) h = (h * 31 + c.charCodeAt(0)) >>> 0;
  const picks: ChallengeDef[] = [];
  const pool = [...POOL];
  while (picks.length < 3 && pool.length) {
    h = (h * 1103515245 + 12345) >>> 0;
    picks.push(pool.splice(h % pool.length, 1)[0]);
  }
  return picks;
}

/** Local calendar day, e.g. "2026-12-05" */
export function today(d = new Date()): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
