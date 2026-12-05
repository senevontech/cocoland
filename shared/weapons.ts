/**
 * Hunting weapons. Each player brings one (chosen before the match, unlocked by level).
 * Weapons only ever hit creatures: tall men, grinners, lake creatures, the legendary beast
 * and the leviathan. Players knock each other about with shoves, never with weapons.
 */
export type WeaponId = 'harpoon' | 'spear' | 'bait' | 'shotgun' | 'flare' | 'assault';

export interface WeaponSpec {
  id: WeaponId;
  name: string;
  /** Short line for the loadout picker */
  blurb: string;
  unlockLevel: number;
  /** Seconds between shots (hold the trigger to keep firing until the magazine is empty) */
  cooldown: number;
  range: number;
  /**
   * single: the best target in the aim cone · cone: every target in the cone ·
   * area: everything around you · throw: lands a lure ahead of you
   */
  pattern: 'single' | 'cone' | 'area' | 'throw';
  /** Aim cone as the minimum dot product with your facing */
  cone: number;
  /** Seconds a hit creature is stunned */
  stun: number;
  /** Damage dealt to creatures with health (tall men, the beast, the leviathan) */
  damage: number;
  /** Visual: tracers per shot and their colour */
  tracers: number;
  color: string;
}

export const WEAPONS: Record<WeaponId, WeaponSpec> = {
  harpoon: { id: 'harpoon', name: 'Harpoon', blurb: 'One target, long stun', unlockLevel: 1, cooldown: 0.8, range: 16, pattern: 'single', cone: 0.5, stun: 4.5, damage: 2, tracers: 1, color: '#e7c27a' },
  spear: { id: 'spear', name: 'Spear gun', blurb: 'Precise and long range', unlockLevel: 2, cooldown: 0.55, range: 24, pattern: 'single', cone: 0.75, stun: 5.5, damage: 3, tracers: 1, color: '#cfe8ff' },
  bait: { id: 'bait', name: 'Bait', blurb: 'Lure tall men away for 6 s', unlockLevel: 3, cooldown: 1.5, range: 14, pattern: 'throw', cone: 0, stun: 0, damage: 0, tracers: 1, color: '#ff9a3c' },
  shotgun: { id: 'shotgun', name: 'Shotgun', blurb: 'Hits everything in a short cone', unlockLevel: 4, cooldown: 0.9, range: 10, pattern: 'cone', cone: 0.3, stun: 3, damage: 4, tracers: 6, color: '#ffe08a' },
  flare: { id: 'flare', name: 'Flare gun', blurb: 'Blinds all nearby, stalls the leviathan', unlockLevel: 6, cooldown: 3.5, range: 22, pattern: 'area', cone: 0, stun: 5, damage: 1, tracers: 1, color: '#ff4d57' },
  assault: { id: 'assault', name: 'Assault gun', blurb: 'Fully automatic, best damage', unlockLevel: 8, cooldown: 0.14, range: 18, pattern: 'single', cone: 0.6, stun: 1.2, damage: 1, tracers: 1, color: '#9dff6a' },
};

/** Every weapon holds this many shots, then reloads */
export const MAG_SIZE = 10;
export const RELOAD_TIME = 2;
/** Seconds to put one weapon away and draw another (no firing meanwhile) */
export const SWITCH_TIME = 0.35;

export const WEAPON_ORDER: WeaponId[] = ['harpoon', 'spear', 'bait', 'shotgun', 'flare', 'assault'];

export function weaponOf(id: string | undefined): WeaponSpec {
  return WEAPONS[(id as WeaponId) in WEAPONS ? (id as WeaponId) : 'harpoon'];
}

/** Weapons a player of this level may take into a match */
export function unlockedWeapons(level: number): WeaponId[] {
  return WEAPON_ORDER.filter((w) => WEAPONS[w].unlockLevel <= level);
}

// --- Hunting -----------------------------------------------------------------
/** Damage within TAKEDOWN_WINDOW seconds that floors a tall man (or grinner) for good */
export const TALLMAN_TAKEDOWN_HP = 12;
export const TAKEDOWN_WINDOW = 8;
export const TAKEDOWN_DOWN_TIME = 18;
export const BEAST_HP = 45;
export const LEVIATHAN_HP = 90;
/** Seconds the leviathan stalls per hit (a flare stalls it for FLARE_STALL) */
export const LEVIATHAN_HIT_STALL = 0.15;
/** A flare can't stall the leviathan again until this long after its last flare stall ended */
export const FLARE_STALL_RECOVERY = 5;
export const FLARE_STALL = 3;
export const BAIT_TIME = 6;
export const BAIT_RADIUS = 45;

export const BOUNTY = {
  creature: 5,
  stun: 10,
  takedown: 100,
  beast: 300,
  leviathanFinal: 150,
  leviathanShare: 40,
} as const;

/** A bot's weapon: tougher bots carry better guns, with a little variety between them */
export function botWeapon(difficulty: 'easy' | 'normal' | 'hard' | undefined, index: number): WeaponId {
  const pool: Record<string, WeaponId[]> = {
    easy: ['harpoon', 'harpoon', 'bait'],
    normal: ['spear', 'harpoon', 'shotgun', 'bait'],
    hard: ['spear', 'shotgun', 'assault', 'flare'],
  };
  const list = pool[difficulty ?? 'normal'];
  return list[index % list.length];
}
