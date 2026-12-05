import { SeededRng } from './maps.js';
import {
  BAIT_RADIUS,
  BAIT_TIME,
  BEAST_HP,
  BOUNTY,
  FLARE_STALL,
  FLARE_STALL_RECOVERY,
  MAG_SIZE,
  RELOAD_TIME,
  SWITCH_TIME,
  WEAPON_ORDER,
  LEVIATHAN_HIT_STALL,
  LEVIATHAN_HP,
  TAKEDOWN_DOWN_TIME,
  TAKEDOWN_WINDOW,
  TALLMAN_TAKEDOWN_HP,
  weaponOf,
  type WeaponSpec,
} from './weapons.js';
import type {
  BotDifficulty,
  GameMode,
  MapDefinition,
  MonsterState,
  PlayerInput,
  PlayerRanking,
  PlayerState,
  SimulationState,
  SlabDefinition,
  SlabRuntimeState,
} from './types.js';

export const FIXED_DT = 1 / 60;
export const GRAVITY = 24;
export const JUMP_SPEED = 9.8;
export const WALK_SPEED = 6.2;
export const SPRINT_SPEED = 8.4;
export const PLAYER_RADIUS = 0.36;
export const PLAYER_HEIGHT = 1.75;
export const WATER_Y = 0;
export const WATER_CATCH_Y = 0.04;
export const COYOTE_TIME = 0.11;
export const JUMP_BUFFER = 0.12;
export const SHOVE_COOLDOWN = 3.5;
export const SHOVE_RANGE = 2.05;
export const SHOVE_IMPULSE = 8.4;
export const CATCH_DURATION = 0.55;
export const RESPAWN_DURATION = 1.6;
export const COOP_RESPAWN_DURATION = 4.0;
export const SINK_HOLD_TIME = 0.95;
export const SINK_DOWN_TIME = 0.45;
export const SINK_RESURFACE_DELAY = 3.2;

// Monster strike (telegraphed breach attack on players standing on slabs)
export const STRIKE_RADIUS = 1.45;
export const STRIKE_LOCK_TIME = 0.5; // final part of windup where the target zone stops tracking
export const STRIKE_HUNT_RANGE = 9.5;
export const STRIKE_KNOCKBACK = 7.8;
export const STRIKE_LIFT = 5.2;
export const STRIKE_DODGE_HEIGHT = 0.85; // airborne players this far above the zone dodge it

// Surface grip (ground acceleration). Default footing is 16.
export const GROUND_GRIP = 16;
export const ICE_GRIP = 1.9;
export const TILE_GRIP = 6.5;
/** Thin ice cracks faster than crumbling ruins */
export const THIN_ICE_HOLD_FACTOR = 0.62;

// Lava vents
export const VENT_WARN_TIME = 1.4;
export const VENT_ERUPT_TIME = 0.55;
export const VENT_LAUNCH_SPEED = 14.5;
export const VENT_THROW = 4.2;
export const VENT_STUN = 0.35;

// Health: the lake monsters wound, they don't kill outright
export const PLAYER_MAX_HEALTH = 100;
export const MONSTER_DAMAGE = 34; // three wounds and you're taken
export const HURT_GRACE = 1.6;
export const HEALTH_REGEN_DELAY = 5;
export const HEALTH_REGEN_RATE = 7; // per second once healing

// Harpoon: stuns a lake monster... and wakes the Deep One
export const HARPOON_COOLDOWN = 5;
export const HARPOON_RANGE = 16;
export const HARPOON_STUN = 4.5;

// The Deep One (serpent)
export const SERPENT_DEEP_Y = -4.5;
export const SERPENT_GRACE = 6;
export const SERPENT_SURFACE_GAP: [number, number] = [2.5, 6];
export const SERPENT_RISE_TIME = 2.4;
export const SERPENT_SINK_TIME = 2.2;
export const SERPENT_STRIKE_TIME = 0.38;
export const SERPENT_DEVOUR_TIME = 1.5;
/** Water contact this close to the serpent is fatal (lurking / surfaced) */
export const SERPENT_WATER_RANGE = 14;
export const SERPENT_WATER_RANGE_UP = 30;
/** A harpoon thrown this close to the serpent provokes it (lurking / surfaced) */
export const SERPENT_PROVOKE_RANGE = 26;
export const SERPENT_PROVOKE_RANGE_UP = 45;

// The Tall Men: wading giants. Fall in the water and they come for you; only land is safe.
/** true = tall men only (no anglerfish / serpent) and players swim instead of being bitten */
export const TALLMEN_RULES = true;
/** The tall men themselves: kept in the code but switched off (only the grinners hunt the lake) */
export const TALLMEN_ACTIVE = false;
export const TALLMAN_HEIGHT = 14;
/** Share of his height under the water (0.27 = knee deep, 0.45 = waist deep) */
export const TALLMAN_SUBMERGE = 0.45;
export const TALLMAN_WALK_SPEED = 3.6;
/** Full-tilt run at a swimmer (giant strides: ~4x a swimming player, ~2x a sprinting one) */
export const TALLMAN_RUSH_SPEED = 45;
/** Within this distance he lunges, faster still */
export const TALLMAN_LUNGE_RANGE = 14;
export const TALLMAN_LUNGE_SPEED = 40;
export const TALLMAN_ACCEL = 10;
export const TALLMAN_TURN_WANDER = 0.7;
export const TALLMAN_TURN_HUNT = 6;
/** How far away a tall man notices a swimmer (covers the whole lake) */
export const TALLMAN_SENSE_RANGE = 300;
/** While wandering they shadow the players: wander spots are this far (min..max) from someone */
export const TALLMAN_STALK_DIST: [number, number] = [12, 28];
/** A swimmer this close (horizontally) gets snatched */
export const TALLMAN_REACH = 4.2;
export const TALLMAN_GRAB_TIME = 0.7;
/** Lift to the mouth, rear back, bite, chew (the client times the bite at 68% of this) */
export const TALLMAN_HOLD_TIME = 2.6;
export const TALLMAN_STARE_TIME = 3;

// The Grinners: two gaunt three-eyed giants with huge heads living in the lake. Each squats on the
// lake floor near a player with the water up to its nose, barely moving; the moment anyone touches
// the water it springs up (waist deep) and is on them in a second or two.
export const GRINNER_COUNT = 2;
/** Game units per metre of the Blender model (its body is as tall as a tall man; the oversized head adds more) */
export const GRINNER_SCALE = TALLMAN_HEIGHT / 2.2;
/** Height to the top of the (oversized) head: the model is 2.52 m */
export const GRINNER_HEIGHT = GRINNER_SCALE * 2.52;
/** Its feet stay on the lake floor: standing, the water reaches its waist (hips at 0.95 m on the model) */
export const GRINNER_FLOOR_Y = -GRINNER_SCALE * 0.95;
/** Seconds to spring up out of the squat (and to squat back down) */
export const GRINNER_RISE_TIME = 0.3;
/** How close (min..max) it keeps to the player it shadows */
export const GRINNER_FOLLOW_DIST: [number, number] = [14, 24];
/** Squatting, it barely moves: a slow creep after its player */
export const GRINNER_LURK_SPEED = 1.2;
export const GRINNER_LURK_ACCEL = 2;
/** Rush at a swimmer, at once: ~15x a swimming player */
export const GRINNER_RUSH_SPEED = 40;
export const GRINNER_RUSH_ACCEL = 40;
export const GRINNER_TURN = 3;
export const GRINNER_RUSH_TURN = 14;
/** A swimmer this close gets grabbed */
export const GRINNER_REACH = 4.2;
/** Grab clip: 12 frames */
export const GRINNER_GRAB_TIME = 0.5;
/** Eat clip: 60 frames (hands to the mouth, three bites, swallow) */
export const GRINNER_HOLD_TIME = 2.5;
export const GRINNER_STARE_TIME = 1.4;
/** Re-pick which player it shadows this often (seconds) */
export const GRINNER_FOLLOW_SWAP = 14;
/** Swimming: feet this far under the surface, slow strokes, and a kick to climb out */
export const SWIM_Y = -0.95;
export const SWIM_SPEED = 2.6;
export const SWIM_SPRINT_SPEED = 3.4;
export const SWIM_JUMP_SPEED = 9.4;

/** Grace period before the first storm gust */
export const GUST_GRACE = 6;

// --- Relics, the leviathan, tidal waves, whirlpools, currents, bounties ---
/** Relics needed to open your finish gate (of map.relics, usually 5) */
export const RELICS_REQUIRED = 3;
export const RELIC_PICKUP_RADIUS = 1.5;
/** The leviathan surfaces at the start shore this long before it starts to move */
export const BOSS_RISE_DELAY = 6;
export const BOSS_START_Z = -6;
export const BOSS_SPEED_START = 2.2;
export const BOSS_SPEED_MAX = 4.8;
/** Seconds for it to reach full speed */
export const BOSS_ACCEL_TIME = 70;
/** Feet below this height when the wave passes = knocked off (jumping over it is the dodge) */
export const TIDE_CREST_Y = 1.55;
export const TIDE_BAND = 2.2;
export const TIDE_PUSH = 6.5;
export const TIDE_LIFT = 3.4;
export const TIDE_STUN = 0.45;
/** Inward drag (m/s) on swimmers at a whirlpool's edge; under at the eye */
export const WHIRL_PULL = 1.8;
export const WHIRL_DROWN_R = 1.3;
/** How hard a current takes hold of swimmers (airborne players get less) */
export const CURRENT_GRIP = 1.6;
export const BOUNTY_TALLMAN = 25;
export const BOUNTY_GRINNER = 40;
export const BOUNTY_MONSTER = 10;
export const HUNT_HEAL = 35;
/** After a successful hunt the harpoon recharges HUNT_BUFF_RATE x faster for HUNT_BUFF s */
export const HUNT_BUFF = 10;
export const HUNT_BUFF_RATE = 2.5;

export function relicCount(p: PlayerState): number {
  let n = 0;
  for (let m = p.relicMask; m; m &= m - 1) n++;
  return n;
}

/** Relics this map asks for (0 when it has none, or in Last Survivor) */
export function relicsRequired(state: SimulationState): number {
  const n = state.map.relics?.length ?? 0;
  return state.mode === 'last_survivor' ? 0 : Math.min(RELICS_REQUIRED, n);
}

/**
 * Relics this player still has to bring to open their gate. Relics the leviathan has already
 * swept past are lost to everyone, so they stop counting: the gate never asks for the impossible.
 */
export function relicsNeeded(state: SimulationState, p: PlayerState): number {
  const required = relicsRequired(state);
  if (required === 0) return 0;
  const have = relicCount(p);
  const bossZ = bossZAt(state);
  if (bossZ === null) return Math.max(0, required - have);
  let reachable = 0;
  state.map.relics!.forEach((r, i) => {
    if (!(p.relicMask & (1 << i)) && r.z > bossZ) reachable++;
  });
  return Math.max(0, Math.min(required, have + reachable) - have);
}

export function gateOpen(state: SimulationState, p: PlayerState): boolean {
  return relicsNeeded(state, p) === 0;
}

/** Where the leviathan's sweep line is (null while it sleeps). Pure function of match time. */
export function bossZAt(state: SimulationState): number | null {
  if (state.bossSince === null || state.bossDown) return null;
  const t = state.elapsed - state.bossSince - BOSS_RISE_DELAY - state.bossPause;
  if (t <= 0) return BOSS_START_Z;
  const T = BOSS_ACCEL_TIME;
  const dv = BOSS_SPEED_MAX - BOSS_SPEED_START;
  const d = BOSS_SPEED_START * t + (t < T ? (dv * t * t) / (2 * T) : dv * (T / 2 + (t - T)));
  return BOSS_START_Z + d;
}

export interface TideSample {
  phase: 'none' | 'warn' | 'sweep';
  /** Direction the wall travels along X */
  dir: number;
  /** X of the wave front */
  front: number;
  /** Which wave (each one hits a player once) */
  index: number;
  progress: number;
}

/** Deterministic tidal wave state from match time (no net state needed). */
export function tideAt(map: MapDefinition, elapsed: number): TideSample {
  const c = map.tide;
  if (!c || elapsed < c.grace) return { phase: 'none', dir: 0, front: 0, index: -1, progress: 0 };
  const t = elapsed - c.grace;
  const k = Math.floor(t / c.period);
  const local = t - k * c.period;
  const dir = hash01(k * 5.71 + map.seed * 0.37) < 0.5 ? -1 : 1;
  const half = map.lakeWidth * 0.5 + 6;
  const travel = (2 * half) / c.speed;
  if (local < c.warning) return { phase: 'warn', dir, front: -dir * half, index: k, progress: local / c.warning };
  if (local < c.warning + travel) {
    const s = local - c.warning;
    return { phase: 'sweep', dir, front: -dir * half + dir * c.speed * s, index: k, progress: s / travel };
  }
  return { phase: 'none', dir, front: 0, index: k, progress: 0 };
}

export type VentPhase = 'idle' | 'warn' | 'erupt';

/** Deterministic vent cycle: idle -> warn (bubbling) -> erupt (launch). */
export function ventPhaseAt(def: SlabDefinition, elapsed: number): VentPhase {
  if (def.style !== 'vent') return 'idle';
  const period = def.ventPeriod ?? 6;
  const t = (((elapsed + (def.ventPhase ?? 0)) % period) + period) % period;
  if (t >= period - VENT_ERUPT_TIME) return 'erupt';
  if (t >= period - VENT_ERUPT_TIME - VENT_WARN_TIME) return 'warn';
  return 'idle';
}

export interface GustSample {
  phase: 'none' | 'warn' | 'blow';
  dir: number;
  /** 0..1 progress through the current phase */
  progress: number;
}

/** Deterministic storm gust state purely from match time (no extra net state needed). */
export function gustAt(map: MapDefinition, elapsed: number): GustSample {
  const g = map.gust;
  if (!g || elapsed < GUST_GRACE) return { phase: 'none', dir: 0, progress: 0 };
  const t = elapsed - GUST_GRACE;
  const k = Math.floor(t / g.period);
  const local = t - k * g.period;
  const dir = hash01(k * 3.17 + map.seed) < 0.5 ? -1 : 1;
  if (local < g.warning) return { phase: 'warn', dir, progress: local / g.warning };
  if (local < g.warning + g.duration) return { phase: 'blow', dir, progress: (local - g.warning) / g.duration };
  return { phase: 'none', dir, progress: 0 };
}

/** Time limit scales with course length so marathon maps stay finishable. */
export function computeTimeLimit(mode: GameMode, map: MapDefinition): number {
  const L = map.courseLength;
  switch (mode) {
    case 'last_survivor':
      return 120;
    case 'respawn_rush':
      return Math.round(70 + L * 1.6);
    case 'coop':
      return Math.round(80 + L * 1.8);
    default:
      // relic detours roughly double a crossing
      return Math.round(60 + L * 1.5);
  }
}

export interface PlayerInitConfig {
  id: string;
  name: string;
  color: string;
  isBot: boolean;
  botDifficulty?: BotDifficulty;
  /** Weapon id (shared/weapons.ts) to start with; harpoon when omitted */
  weapon?: string;
  /** Every weapon this player may switch to in the match (their unlocked ones) */
  weapons?: string[];
}

export function createInitialSimulation(
  map: MapDefinition,
  mode: GameMode,
  playerConfigs: PlayerInitConfig[],
  skipCountdown = false
): SimulationState {
  const slabs: SlabRuntimeState[] = map.slabs.map((def) => ({
    id: def.id,
    x: def.x,
    y: def.y,
    z: def.z,
    vx: 0,
    vy: 0,
    vz: 0,
    tiltX: 0,
    tiltZ: 0,
    sinkPhase: 'idle',
    sinkTimer: 0,
    permanentlySunk: false,
  }));

  const count = playerConfigs.length;
  const spacing = Math.min(2.2, (map.lakeWidth - 6) / Math.max(1, count));
  const startOffset = -((count - 1) * spacing) / 2;

  const players: PlayerState[] = playerConfigs.map((cfg, idx) => {
    const spawnX = startOffset + idx * spacing;
    const spawnY = map.shoreHeight;
    const spawnZ = 0;
    return {
      id: cfg.id,
      name: cfg.name,
      isBot: cfg.isBot,
      botDifficulty: cfg.botDifficulty,
      color: cfg.color,
      x: spawnX,
      y: spawnY,
      z: spawnZ,
      vx: 0,
      vy: 0,
      vz: 0,
      yaw: 0,
      grounded: true,
      standingSlabId: 'start_shore',
      status: 'alive',
      coyoteTimer: COYOTE_TIME,
      jumpBufferTimer: 0,
      shoveCooldown: 0,
      shoveAnimTimer: 0,
      stunTimer: 0,
      catchTimer: 0,
      respawnTimer: 0,
      checkpointIndex: 0,
      checkpointX: spawnX,
      checkpointY: spawnY,
      checkpointZ: spawnZ,
      finishTime: null,
      maxProgressZ: 0,
      survivalTime: 0,
      deaths: 0,
      shovesLanded: 0,
      health: PLAYER_MAX_HEALTH,
      sinceHurt: 99,
      hurtGrace: 0,
      harpoonCooldown: 0,
      swimming: false,
      relicMask: 0,
      bounty: 0,
      huntBuff: 0,
      tideHit: -1,
      weapon: weaponOf(cfg.weapon).id,
      arsenal: arsenalOf(cfg),
      mags: WEAPON_ORDER.map(() => MAG_SIZE),
      switchTimer: 0,
      bossDamage: 0,
      ammo: MAG_SIZE,
      reloadTimer: 0,
      combo: 0,
      bestCombo: 0,
      comboSlab: null,
      lastProcessedInputSeq: 0,
    };
  });

  const monsters = [...createMonstersForMap(map), ...createCreatures(map), createBeast(map)];

  const timeLimit = computeTimeLimit(mode, map);

  return {
    map,
    mode,
    phase: skipCountdown ? 'playing' : 'countdown',
    tick: 0,
    elapsed: 0,
    countdownTimer: skipCountdown ? 0 : 3.0,
    timeLeft: timeLimit,
    finishingTimer: 0,
    wave: 0,
    waveTimer: mode === 'last_survivor' ? 9.0 : 0,
    startShoreSubmerged: false,
    players,
    slabs,
    monsters,
    events: [],
    winnerId: null,
    coopSuccess: null,
    endReason: null,
    bossSince: null,
    bossHp: 0,
    bossPause: 0,
    bossStallUntil: 0,
    bossDown: false,
    baits: [],
  };
}

/** 1 tall man on small lakes, 2 on big ones (the grinners do the rest). */
export function tallManCount(map: MapDefinition): number {
  return clamp(Math.round((map.lakeWidth * map.courseLength) / 10000) - 2, 1, 2);
}

/** Two grinners in every lake, spread along it, lurking. */
function createGrinners(map: MapDefinition): MonsterState[] {
  const rng = new SeededRng(map.seed + 727);
  const out: MonsterState[] = [];
  for (let i = 0; i < GRINNER_COUNT; i++) {
    const x = (i % 2 === 0 ? 1 : -1) * map.lakeWidth * rng.range(0.1, 0.3);
    const z = map.courseLength * (0.15 + 0.2 * i);
    out.push({
      id: `grinner-${i}`,
      kind: 'grinner',
      homeX: x,
      homeZ: z,
      x,
      y: GRINNER_FLOOR_Y,
      z,
      yaw: rng.range(0, Math.PI * 2),
      patrolRadiusX: 0,
      patrolRadiusZ: 0,
      patrolSpeed: 0,
      patrolPhase: rng.range(0, 100),
      mode: 'lurking',
      targetPlayerId: null,
      actionTimer: 0,
      jawOpen: 0,
      strikeX: x,
      strikeY: 0,
      strikeZ: z,
      strikeWindup: 0,
      strikeCooldown: 0,
      rise: 0,
    });
  }
  return out;
}

function createTallMen(map: MapDefinition): MonsterState[] {
  const rng = new SeededRng(map.seed + 313);
  const n = tallManCount(map);
  const out: MonsterState[] = [];
  for (let i = 0; i < n; i++) {
    const x = (i % 2 === 0 ? -1 : 1) * map.lakeWidth * rng.range(0.12, 0.32);
    const z = map.courseLength * (0.22 + (0.62 * (i + 0.5)) / n);
    out.push({
      id: `tallman-${i}`,
      kind: 'tallman',
      homeX: x,
      homeZ: z,
      x,
      y: 0,
      z,
      yaw: rng.range(0, Math.PI * 2),
      patrolRadiusX: 0,
      patrolRadiusZ: 0,
      patrolSpeed: 0,
      patrolPhase: rng.range(0, 100),
      mode: 'patrol',
      targetPlayerId: null,
      actionTimer: rng.range(0, 3),
      jawOpen: 0,
      strikeX: x,
      strikeY: 0,
      strikeZ: z,
      strikeWindup: 0,
      strikeCooldown: 0,
    });
  }
  return out;
}

function createMonstersForMap(map: MapDefinition): MonsterState[] {
  if (TALLMEN_RULES) return [...(TALLMEN_ACTIVE ? createTallMen(map) : []), ...createGrinners(map)];
  const rng = new SeededRng(map.seed + 99);
  const monsters: MonsterState[] = [];
  const count = map.monsterCount;
  // Haunt the routes: home each monster beside an evenly-spaced lake slab
  const anchors = map.slabs.filter((s) => s.type !== 'checkpoint');
  const halfW = map.lakeWidth * 0.5 - 3;

  for (let i = 0; i < count; i++) {
    const a = anchors.length > 0 ? anchors[Math.floor(((i + 0.5) / count) * anchors.length)] : null;
    const side = rng.next() < 0.5 ? -1 : 1;
    const homeX = a
      ? Math.max(-halfW, Math.min(halfW, a.x + side * (a.width * 0.5 + rng.range(1.5, 3.5))))
      : (i % 2 === 0 ? -1 : 1) * rng.range(2.5, 6.5);
    const homeZ = a ? Math.max(6, Math.min(map.courseLength - 6, a.z + rng.range(-2, 2))) : 6 + ((i + 0.5) / count) * (map.courseLength - 12);
    monsters.push({
      id: `monster-${i}`,
      homeX,
      homeZ,
      x: homeX,
      y: -0.22,
      z: homeZ,
      yaw: rng.range(0, Math.PI * 2),
      patrolRadiusX: rng.range(4.5, 8.0),
      patrolRadiusZ: rng.range(1.6, 2.8),
      patrolSpeed: rng.range(0.55, 0.95),
      patrolPhase: rng.range(0, Math.PI * 2),
      mode: 'patrol',
      targetPlayerId: null,
      actionTimer: 0,
      jawOpen: 0,
      strikeX: homeX,
      strikeY: 0,
      strikeZ: homeZ,
      strikeWindup: map.strikeWindup,
      // Stagger the first strikes so the opening seconds are survivable
      strikeCooldown: 3.5 + rng.range(0, map.strikeInterval * 1.4),
    });
  }

  // The Deep One: one per lake, starts far out and deep
  const sx = rng.range(-map.lakeWidth * 0.2, map.lakeWidth * 0.2);
  const sz = map.courseLength * 0.55;
  monsters.push({
    id: 'serpent',
    kind: 'serpent',
    homeX: sx,
    homeZ: sz,
    x: sx,
    y: SERPENT_DEEP_Y,
    z: sz,
    yaw: rng.range(0, Math.PI * 2),
    patrolRadiusX: 0,
    patrolRadiusZ: 0,
    patrolSpeed: 0,
    patrolPhase: rng.range(0, Math.PI * 2),
    mode: 'lurking',
    targetPlayerId: null,
    actionTimer: 0,
    jawOpen: 0,
    strikeX: sx,
    strikeY: 0,
    strikeZ: sz,
    strikeWindup: 0,
    strikeCooldown: SERPENT_GRACE + rng.range(0, 3),
    gripX: sx,
    gripY: 0,
    gripZ: sz,
    gripSlabId: null,
    rise: 1,
  });
  return monsters;
}

/** Cheap deterministic hash -> [0,1) used for strike timing variance. */
function hash01(n: number): number {
  const s = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return s - Math.floor(s);
}

export function stepSimulation(
  state: SimulationState,
  inputsByPlayerId: Map<string, PlayerInput>,
  dt: number = FIXED_DT
): void {
  state.events = [];

  if (state.phase === 'ended') {
    updateMonsters(state, dt);
    return;
  }

  state.tick += 1;

  if (state.phase === 'countdown') {
    state.countdownTimer -= dt;
    updateSlabs(state, dt);
    updateMonsters(state, dt);
    if (state.countdownTimer <= 0) {
      state.countdownTimer = 0;
      state.phase = 'playing';
    }
    return;
  }

  state.elapsed += dt;
  state.timeLeft = Math.max(0, state.timeLeft - dt);

  // Storm gust telegraph / onset events
  if (state.map.gust) {
    const now = gustAt(state.map, state.elapsed);
    const prev = gustAt(state.map, state.elapsed - dt);
    if (now.phase !== prev.phase && now.phase !== 'none') {
      state.events.push({ type: now.phase === 'warn' ? 'gust_warn' : 'gust', dir: now.dir, x: 0, y: 0, z: 0 });
    }
  }

  // Tidal wave telegraph / launch
  if (state.map.tide) {
    const now = tideAt(state.map, state.elapsed);
    const prev = tideAt(state.map, state.elapsed - dt);
    if (now.phase !== prev.phase && now.phase !== 'none') {
      state.events.push({ type: now.phase === 'warn' ? 'tide_warn' : 'tide', dir: now.dir, x: now.front, y: 0, z: 0 });
    }
  }

  // 1. Update slabs (moving & sinking)
  updateSlabs(state, dt);

  // 2. Last Survivor wave escalation
  if (state.mode === 'last_survivor') {
    updateLastSurvivorWaves(state, dt);
  }

  // 3. Update players
  const slabDefMap = new Map<string, SlabDefinition>();
  for (const def of state.map.slabs) {
    slabDefMap.set(def.id, def);
  }

  for (const player of state.players) {
    if (player.status === 'alive') {
      player.survivalTime += dt;
      const input = inputsByPlayerId.get(player.id);
      if (input) {
        player.lastProcessedInputSeq = input.seq;
      }
      tickPlayerHealth(player, dt);
      updateAlivePlayer(state, player, input, slabDefMap, dt);
    } else if (player.status === 'catching') {
      player.catchTimer -= dt;
      player.y = Math.max(-0.55, player.y - dt * 0.85);
      if (player.catchTimer <= 0) {
        if (state.mode === 'race_survival' || state.mode === 'last_survivor') {
          player.status = 'eliminated';
        } else {
          player.status = 'respawning';
          player.respawnTimer =
            state.mode === 'coop' ? COOP_RESPAWN_DURATION : RESPAWN_DURATION;
        }
      }
    } else if (player.status === 'respawning') {
      player.respawnTimer -= dt;
      if (player.respawnTimer <= 0) {
        respawnPlayer(state, player);
      }
    }
  }

  // The leviathan takes everyone its sweep line passes
  const bossZ = bossZAt(state);
  if (bossZ !== null) {
    for (const p of state.players) {
      if (p.status === 'alive' && p.z < bossZ) takePlayer(state, p, 'boss_catch');
    }
  }

  // 4. Player-vs-player soft collision & shoves
  resolvePlayerCollisions(state);
  processShoves(state, inputsByPlayerId);
  processWeapons(state, inputsByPlayerId);
  if (state.bossSince !== null && !state.bossDown && state.elapsed < state.bossStallUntil) state.bossPause += dt;
  if (state.baits.length) state.baits = state.baits.filter((b) => b.until > state.elapsed);

  // 5. Update monsters (patrol & water-catch surges)
  updateMonsters(state, dt);

  // 6. Evaluate match end conditions
  evaluateMatchState(state, dt);
}

function updateSlabs(state: SimulationState, dt: number): void {
  const t = state.elapsed;
  for (let i = 0; i < state.slabs.length; i++) {
    const def = state.map.slabs[i];
    const rt = state.slabs[i];

    const prevX = rt.x;
    const prevY = rt.y;
    const prevZ = rt.z;

    if (def.style === 'vent' && state.phase === 'playing') {
      const now = ventPhaseAt(def, t);
      const prev = ventPhaseAt(def, t - dt);
      if (now !== prev && now !== 'idle') {
        state.events.push({ type: now === 'warn' ? 'vent_warn' : 'vent_erupt', slabId: def.id, x: rt.x, y: rt.y, z: rt.z });
      }
    }

    if (def.type === 'moving') {
      const range = def.moveRange ?? 3.0;
      const speed = def.moveSpeed ?? 1.2;
      const phase = def.movePhase ?? 0;
      const offset = Math.sin(t * speed + phase) * range;
      if (def.moveAxis === 'x') {
        rt.x = def.x + offset;
      } else if (def.moveAxis === 'z') {
        rt.z = def.z + offset;
      } else if (def.moveAxis === 'y') {
        rt.y = def.y + offset * 0.4;
      } else if (def.moveAxis === 'orbit') {
        // circling a whirlpool: rigid rotation, so gaps inside the ring never change
        const a = phase + t * speed;
        rt.x = (def.orbitX ?? def.x) + Math.cos(a) * range;
        rt.z = (def.orbitZ ?? def.z) + Math.sin(a) * range;
      }
    }

    if (rt.permanentlySunk) {
      rt.sinkPhase = 'sunk';
      rt.y = THREE_LERP(rt.y, def.y - 2.6, Math.min(1, dt * 4));
      rt.tiltX *= 0.92;
      rt.tiltZ *= 0.92;
    } else if (rt.sinkPhase === 'warning') {
      rt.sinkTimer -= dt;
      // Tremble before sinking
      const wobble = Math.sin(t * 36) * 0.055;
      rt.tiltX = wobble;
      rt.tiltZ = Math.cos(t * 29) * 0.055;
      if (rt.sinkTimer <= 0) {
        rt.sinkPhase = 'sunk';
        rt.sinkTimer = SINK_DOWN_TIME + SINK_RESURFACE_DELAY;
        state.events.push({
          type: 'slab_sink',
          slabId: def.id,
          x: rt.x,
          y: rt.y,
          z: rt.z,
        });
      }
    } else if (rt.sinkPhase === 'sunk') {
      rt.sinkTimer -= dt;
      rt.y = THREE_LERP(rt.y, def.y - 2.3, Math.min(1, dt * 6));
      rt.tiltX *= 0.9;
      rt.tiltZ *= 0.9;
      if (rt.sinkTimer <= 0 && def.type === 'sinking' && state.mode !== 'last_survivor') {
        rt.sinkPhase = 'rising';
        rt.sinkTimer = 0.6;
      }
    } else if (rt.sinkPhase === 'rising') {
      rt.sinkTimer -= dt;
      rt.y = THREE_LERP(rt.y, def.y, Math.min(1, dt * 7));
      if (rt.sinkTimer <= 0) {
        rt.y = def.y;
        rt.sinkPhase = 'idle';
        rt.tiltX = 0;
        rt.tiltZ = 0;
      }
    } else {
      rt.tiltX *= 0.85;
      rt.tiltZ *= 0.85;
    }

    rt.vx = (rt.x - prevX) / dt;
    rt.vy = (rt.y - prevY) / dt;
    rt.vz = (rt.z - prevZ) / dt;
  }
}

function updateLastSurvivorWaves(state: SimulationState, dt: number): void {
  state.waveTimer -= dt;
  if (state.waveTimer > 0) return;

  state.wave += 1;
  state.waveTimer = Math.max(4.5, 8.0 - state.wave * 0.45);

  if (state.wave === 1) {
    state.startShoreSubmerged = true;
    state.events.push({
      type: 'slab_sink',
      x: 0,
      y: 0,
      z: 0,
    });
  }

  // Pick up to 2–3 non-sunk slabs (never sinking the very last 2 slabs)
  const candidates = state.slabs
    .map((rt, idx) => ({ rt, def: state.map.slabs[idx] }))
    .filter((item) => !item.rt.permanentlySunk && item.rt.sinkPhase === 'idle')
    .sort((a, b) => a.def.z - b.def.z);

  if (candidates.length <= 2) return;

  const sinkCount = Math.min(3, candidates.length - 2);
  const rng = new SeededRng(state.map.seed + state.wave * 313);

  // Bias toward backmost slabs with slight randomness
  for (let i = 0; i < sinkCount; i++) {
    const poolEnd = Math.min(candidates.length, 4 + i);
    const pickIdx = rng.int(0, poolEnd - 1);
    const chosen = candidates.splice(pickIdx, 1)[0];
    if (!chosen) break;
    chosen.rt.sinkPhase = 'warning';
    chosen.rt.sinkTimer = 2.6;
    chosen.rt.permanentlySunk = false;
    // Mark after warning so it sinks permanently once triggered
    // We handle permanent flag by checking mode in updateSlabs? Better: set permanentlySunk on warning completion if last_survivor
    // Let's set a clean pattern: mark permanentlySunk when wave sinks it -> let's handle in a helper
    markPermanentAfterWarn(state, chosen.rt);
  }
}

function markPermanentAfterWarn(state: SimulationState, rt: SlabRuntimeState): void {
  if (state.mode === 'last_survivor') {
    // Because updateSlabs only resurfaces when `def.type === 'sinking' && state.mode !== 'last_survivor'`,
    // any slab that reaches 'sunk' in last_survivor stays sunk!
    state.events.push({
      type: 'slab_warn',
      slabId: rt.id,
      x: rt.x,
      y: rt.y,
      z: rt.z,
    });
  }
}

function updateAlivePlayer(
  state: SimulationState,
  player: PlayerState,
  input: PlayerInput | undefined,
  slabDefMap: Map<string, SlabDefinition>,
  dt: number
): void {
  // Cooldowns & timers
  player.shoveCooldown = Math.max(0, player.shoveCooldown - dt);
  player.shoveAnimTimer = Math.max(0, player.shoveAnimTimer - dt);
  player.stunTimer = Math.max(0, player.stunTimer - dt);

  if (player.grounded) {
    player.coyoteTimer = COYOTE_TIME;
  } else {
    player.coyoteTimer = Math.max(0, player.coyoteTimer - dt);
  }

  if (input?.jump) {
    player.jumpBufferTimer = JUMP_BUFFER;
  } else {
    player.jumpBufferTimer = Math.max(0, player.jumpBufferTimer - dt);
  }

  // Carry platform velocity when standing on a moving slab
  if (player.grounded && player.standingSlabId) {
    const slabRt = state.slabs.find((s) => s.id === player.standingSlabId);
    if (slabRt) {
      player.x += slabRt.vx * dt;
      player.z += slabRt.vz * dt;
      if (slabRt.sinkPhase === 'sunk') {
        player.grounded = false;
        player.standingSlabId = null;
      } else {
        player.y = slabRt.y;
      }
    }
  }

  // Horizontal movement from camera-relative input
  const moveX = input ? clamp(input.moveX, -1, 1) : 0;
  const moveZ = input ? clamp(input.moveZ, -1, 1) : 0;
  if (input) {
    player.yaw = input.yaw;
  }

  const len = Math.hypot(moveX, moveZ);
  const normX = len > 1 ? moveX / len : moveX;
  const normZ = len > 1 ? moveZ / len : moveZ;

  // Forward vector from yaw (yaw = 0 faces +Z toward Finish Shore)
  const sinY = Math.sin(player.yaw);
  const cosY = Math.cos(player.yaw);
  // +moveZ = forward (+Z when yaw=0), +moveX = strafe right (-X when facing +Z in right-handed Three.js)
  const worldDirX = normZ * sinY - normX * cosY;
  const worldDirZ = normZ * cosY + normX * sinY;

  const targetSpeed = player.swimming
    ? input?.sprint
      ? SWIM_SPRINT_SPEED
      : SWIM_SPEED
    : input?.sprint
      ? SPRINT_SPEED
      : WALK_SPEED;
  const desiredVx = worldDirX * targetSpeed;
  const desiredVz = worldDirZ * targetSpeed;

  let grip = GROUND_GRIP;
  if (player.grounded && player.standingSlabId) {
    const surface = slabDefMap.get(player.standingSlabId)?.style;
    if (surface === 'ice') grip = ICE_GRIP;
    else if (surface === 'tile' || surface === 'float') grip = TILE_GRIP;
  }
  const accel = player.stunTimer > 0 ? 3.5 : player.swimming ? 5 : player.grounded ? grip : 7.5;
  const blend = Math.min(1, accel * dt);
  player.vx += (desiredVx - player.vx) * blend;
  player.vz += (desiredVz - player.vz) * blend;

  // Storm gusts shove everyone sideways (grounded players are partly braced by grip)
  if (state.map.gust) {
    const gust = gustAt(state.map, state.elapsed);
    if (gust.phase === 'blow') player.vx += gust.dir * state.map.gust.strength * dt;
  }

  applyLakeForces(state, player, dt);
  if (player.status !== 'alive') return;

  // Swimming: a strong kick up out of the water is the only way back onto a slab
  if (player.swimming && player.jumpBufferTimer > 0 && player.stunTimer <= 0) {
    const hunted = state.monsters.some(
      (m) => m.targetPlayerId === player.id && (m.mode === 'hunting' || m.mode === 'surging') && Math.hypot(m.x - player.x, m.z - player.z) < 16
    );
    if (hunted) closeCall(state, player, 2);
    player.swimming = false;
    player.y = WATER_Y;
    player.vy = SWIM_JUMP_SPEED;
    player.jumpBufferTimer = 0;
    player.coyoteTimer = 0;
    state.events.push({ type: 'jump', playerId: player.id, x: player.x, y: player.y, z: player.z });
  }

  // Jump execution (coyote + buffer)
  if (!player.swimming && player.jumpBufferTimer > 0 && player.coyoteTimer > 0 && player.stunTimer <= 0) {
    player.vy = JUMP_SPEED;
    player.grounded = false;
    player.standingSlabId = null;
    player.coyoteTimer = 0;
    player.jumpBufferTimer = 0;
    state.events.push({
      type: 'jump',
      playerId: player.id,
      x: player.x,
      y: player.y,
      z: player.z,
    });
  }

  // Gravity & vertical integration (swimmers just bob at swimming depth)
  if (player.swimming) {
    player.vy = (SWIM_Y - player.y) * 4;
  } else if (!player.grounded) {
    player.vy -= GRAVITY * dt;
  }

  const prevY = player.y;
  player.x += player.vx * dt;
  player.y += player.vy * dt;
  player.z += player.vz * dt;

  // Keep within lake side cliffs
  const halfLake = state.map.lakeWidth * 0.5 - PLAYER_RADIUS;
  if (player.x < -halfLake) {
    player.x = -halfLake;
    player.vx = Math.max(0, player.vx);
  } else if (player.x > halfLake) {
    player.x = halfLake;
    player.vx = Math.min(0, player.vx);
  }
  const minZ = -state.map.startShoreDepth + 1;
  const maxZ = state.map.courseLength + state.map.finishShoreDepth - 1;
  if (player.z < minZ) {
    player.z = minZ;
    player.vz = Math.max(0, player.vz);
  } else if (player.z > maxZ) {
    player.z = maxZ;
    player.vz = Math.min(0, player.vz);
  }

  // Swimmers can't swim in under the shores
  if (player.swimming) {
    if (!state.startShoreSubmerged && player.z < 2.2 + PLAYER_RADIUS) {
      player.z = 2.2 + PLAYER_RADIUS;
      player.vz = Math.max(0, player.vz);
    }
    const finishEdge = state.map.courseLength - 2.2 - PLAYER_RADIUS;
    if (state.mode !== 'last_survivor' && player.z > finishEdge) {
      player.z = finishEdge;
      player.vz = Math.min(0, player.vz);
    }
  }

  // Resolve walkable surface landing / standing
  const support = player.swimming ? null : findSupportingSurface(state, player, prevY, slabDefMap);
  if (support) {
    const wasGrounded = player.grounded;
    player.y = support.topY;
    if (player.vy < 0) player.vy = 0;
    player.grounded = true;
    player.standingSlabId = support.id;

    if (!wasGrounded) {
      if (support.id !== player.comboSlab && support.id !== 'start_shore') {
        player.comboSlab = support.id;
        player.combo += 1;
        player.bestCombo = Math.max(player.bestCombo, player.combo);
        const bonus = COMBO_MILESTONES[player.combo];
        if (bonus) {
          player.bounty += bonus;
          state.events.push({ type: 'combo', playerId: player.id, dir: player.combo, x: player.x, y: player.y, z: player.z });
        }
      }
      state.events.push({
        type: 'land',
        playerId: player.id,
        slabId: support.id,
        x: player.x,
        y: player.y,
        z: player.z,
      });
    }

    // Trigger sinking slab if stepped on
    if (support.slabRt && support.slabDef?.type === 'sinking' && support.slabRt.sinkPhase === 'idle') {
      support.slabRt.sinkPhase = 'warning';
      support.slabRt.sinkTimer = SINK_HOLD_TIME * (support.slabDef.style === 'ice' ? THIN_ICE_HOLD_FACTOR : 1);
      state.events.push({
        type: 'slab_warn',
        slabId: support.id,
        x: support.slabRt.x,
        y: support.slabRt.y,
        z: support.slabRt.z,
      });
    }

    // Erupting lava vent: hurl the player skyward and outward
    if (support.slabRt && support.slabDef?.style === 'vent' && ventPhaseAt(support.slabDef, state.elapsed) === 'erupt') {
      let ox = player.x - support.slabRt.x;
      let oz = player.z - support.slabRt.z;
      let ol = Math.hypot(ox, oz);
      if (ol < 0.15) {
        const a = hash01(state.tick * 0.731 + player.x * 13.1) * Math.PI * 2;
        ox = Math.cos(a);
        oz = Math.sin(a);
        ol = 1;
      }
      player.vy = VENT_LAUNCH_SPEED;
      player.vx += (ox / ol) * VENT_THROW;
      player.vz += (oz / ol) * VENT_THROW;
      player.grounded = false;
      player.standingSlabId = null;
      player.stunTimer = Math.max(player.stunTimer, VENT_STUN);
      state.events.push({ type: 'vent_erupt', playerId: player.id, slabId: support.id, x: player.x, y: player.y, z: player.z });
    }

    // Checkpoint activation
    if (support.slabDef?.type === 'checkpoint') {
      const cpIdx = support.slabDef.checkpointIndex ?? 1;
      if (cpIdx > player.checkpointIndex) {
        player.checkpointIndex = cpIdx;
        player.checkpointX = support.slabRt!.x;
        player.checkpointY = support.slabRt!.y;
        player.checkpointZ = support.slabRt!.z;
        state.events.push({
          type: 'checkpoint',
          playerId: player.id,
          slabId: support.id,
          x: player.x,
          y: player.y,
          z: player.z,
        });

        // In Co-op mode, activating a checkpoint revives downed teammates!
        if (state.mode === 'coop') {
          for (const ally of state.players) {
            if (ally.id !== player.id && ally.status === 'respawning') {
              ally.checkpointIndex = Math.max(ally.checkpointIndex, cpIdx);
              ally.checkpointX = support.slabRt!.x;
              ally.checkpointY = support.slabRt!.y;
              ally.checkpointZ = support.slabRt!.z;
              respawnPlayer(state, ally);
            }
          }
        }
      }
    }

    // Finish shore reached (all modes except Last Survivor), through your own gate:
    // without enough relics you can stand on the shore, but the gate won't let you finish
    if (support.id === 'finish_shore' && state.mode !== 'last_survivor' && gateOpen(state, player)) {
      player.status = 'finished';
      player.finishTime = state.elapsed;
      player.maxProgressZ = state.map.courseLength;
      state.events.push({
        type: 'finish',
        playerId: player.id,
        x: player.x,
        y: player.y,
        z: player.z,
      });
    }
  } else {
    player.grounded = false;
    player.standingSlabId = null;
    resolveSlabSideWalls(state, player, slabDefMap);
  }

  collectRelics(state, player);

  // Track forward crossing progress
  player.maxProgressZ = Math.max(player.maxProgressZ, clamp(player.z, 0, state.map.courseLength));

  // Touching the water: the Deep One takes you if it is near, otherwise a lake monster bites
  if (player.status === 'alive' && !player.grounded && !player.swimming && player.y <= WATER_CATCH_Y) {
    if (TALLMEN_RULES) startSwimming(state, player);
    else handleWaterContact(state, player);
  }
}

/** Currents, whirlpools and tidal waves acting on one player. */
function applyLakeForces(state: SimulationState, player: PlayerState, dt: number): void {
  const map = state.map;
  // Currents: bands of fast water; they grip swimmers and nudge anyone jumping over them
  if (map.currents && (player.swimming || !player.grounded)) {
    for (const c of map.currents) {
      if (Math.abs(player.z - c.z) > c.halfDepth) continue;
      const k = Math.min(1, CURRENT_GRIP * (player.swimming ? 1 : 0.45) * dt);
      player.vx += (c.speed - player.vx) * k;
    }
  }
  // Whirlpools: swimmers are swept round and dragged in; at the eye they go under
  if (map.whirlpools && player.swimming) {
    for (const w of map.whirlpools) {
      const dx = player.x - w.x;
      const dz = player.z - w.z;
      const r = Math.hypot(dx, dz);
      if (r > w.radius + 2) continue;
      if (r < WHIRL_DROWN_R) {
        takePlayer(state, player, 'whirl_drown');
        return;
      }
      const tx = -dz / r;
      const tz = dx / r;
      const swirl = w.spin * r;
      const pull = WHIRL_PULL * (1 - r / (w.radius + 2)) + 0.4;
      player.x += (tx * swirl - (dx / r) * pull) * dt;
      player.z += (tz * swirl - (dz / r) * pull) * dt;
    }
  }
  // Tidal wave: a wall of water sweeping along X. Jump over it, or be swept off your feet.
  if (map.tide) {
    const tide = tideAt(map, state.elapsed);
    if (tide.phase === 'sweep' && player.tideHit !== tide.index && Math.abs(player.x - tide.front) < TIDE_BAND) {
      if (!player.swimming && !player.grounded && player.y >= TIDE_CREST_Y) {
        // cleared it in the air
        player.tideHit = tide.index;
        closeCall(state, player, 1);
      } else if (player.swimming || player.y < TIDE_CREST_Y) {
        breakCombo(player);
        player.tideHit = tide.index;
        player.vx += tide.dir * TIDE_PUSH;
        if (!player.swimming) {
          player.vy = Math.max(player.vy, TIDE_LIFT);
          player.grounded = false;
          player.standingSlabId = null;
          player.stunTimer = Math.max(player.stunTimer, TIDE_STUN);
        }
        state.events.push({ type: 'tide_hit', playerId: player.id, dir: tide.dir, x: player.x, y: Math.max(0, player.y), z: player.z });
      }
    }
  }
}

/** Pick up any relic within reach; the first open gate wakes the leviathan. */
function collectRelics(state: SimulationState, player: PlayerState): void {
  const relics = state.map.relics;
  const need = relicsRequired(state);
  if (!relics || need === 0 || player.status !== 'alive') return;
  for (let i = 0; i < relics.length; i++) {
    const bit = 1 << i;
    if (player.relicMask & bit) continue;
    const r = relics[i];
    if (Math.abs(player.x - r.x) > RELIC_PICKUP_RADIUS || Math.abs(player.z - r.z) > RELIC_PICKUP_RADIUS) continue;
    if (player.y < r.y - 2.2 || player.y > r.y + 1.2) continue;
    player.relicMask |= bit;
    state.events.push({ type: 'relic', playerId: player.id, dir: i, x: r.x, y: r.y, z: r.z });
    if (relicCount(player) === need) {
      state.events.push({ type: 'gate_open', playerId: player.id, x: player.x, y: player.y, z: player.z });
      if (state.bossSince === null) {
        state.bossSince = state.elapsed;
        state.events.push({ type: 'boss_rise', playerId: player.id, x: 0, y: 0, z: BOSS_START_Z });
      }
    }
  }
}

export const CLOSE_CALL_BOUNTY = 5;
/** Combo milestones and the bounty they pay */
export const COMBO_MILESTONES: Record<number, number> = { 10: 5, 25: 15, 50: 30, 100: 60 };

/** Taken by the lake itself (leviathan, whirlpool): no monster involved. */
function takePlayer(state: SimulationState, player: PlayerState, type: 'boss_catch' | 'whirl_drown'): void {
  player.status = 'catching';
  player.catchTimer = CATCH_DURATION * 1.6;
  player.grounded = false;
  player.standingSlabId = null;
  player.swimming = false;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  player.deaths += 1;
  state.events.push({ type, playerId: player.id, x: player.x, y: Math.max(0, player.y), z: player.z });
}

/** Into the water: no damage, but every tall man in range is coming. */
/** Got away by a hair: a little bounty and a moment of slow motion on the client */
function closeCall(state: SimulationState, player: PlayerState, kind: 1 | 2 | 3): void {
  player.bounty += CLOSE_CALL_BOUNTY;
  state.events.push({ type: 'close_call', playerId: player.id, dir: kind, x: player.x, y: player.y, z: player.z });
}

function breakCombo(player: PlayerState): void {
  player.combo = 0;
  player.comboSlab = null;
}

/** Into the water: no damage, but every tall man in range is coming. */
function startSwimming(state: SimulationState, player: PlayerState): void {
  breakCombo(player);
  player.swimming = true;
  player.vy = 0;
  player.vx *= 0.35;
  player.vz *= 0.35;
  player.coyoteTimer = 0;
  state.events.push({ type: 'swim_start', playerId: player.id, x: player.x, y: 0, z: player.z });
}

interface SurfaceHit {
  id: string;
  topY: number;
  slabRt?: SlabRuntimeState;
  slabDef?: SlabDefinition;
}

function findSupportingSurface(
  state: SimulationState,
  player: PlayerState,
  prevY: number,
  slabDefMap: Map<string, SlabDefinition>
): SurfaceHit | null {
  const footMargin = PLAYER_RADIUS * 0.72;
  const stepSnap = 0.24;

  // 1. Start Shore
  if (!state.startShoreSubmerged) {
    if (
      player.z >= -state.map.startShoreDepth &&
      player.z <= 2.2 + footMargin &&
      Math.abs(player.x) <= state.map.lakeWidth * 0.5
    ) {
      const topY = state.map.shoreHeight;
      if (player.vy <= 0.1 && prevY >= topY - stepSnap && player.y <= topY + 0.12) {
        return { id: 'start_shore', topY };
      }
    }
  }

  // 2. Finish Shore (disabled in Last Survivor)
  if (state.mode !== 'last_survivor') {
    const finishStartZ = state.map.courseLength - 2.2 - footMargin;
    if (
      player.z >= finishStartZ &&
      player.z <= state.map.courseLength + state.map.finishShoreDepth &&
      Math.abs(player.x) <= state.map.lakeWidth * 0.5
    ) {
      const topY = state.map.shoreHeight;
      if (player.vy <= 0.1 && prevY >= topY - stepSnap && player.y <= topY + 0.12) {
        return { id: 'finish_shore', topY };
      }
    }
  }

  // 3. Lake Slabs
  let bestHit: SurfaceHit | null = null;
  for (let i = 0; i < state.slabs.length; i++) {
    const rt = state.slabs[i];
    if (rt.sinkPhase === 'sunk' || rt.y <= 0.08) continue;
    const def = slabDefMap.get(rt.id);
    if (!def) continue;

    const halfW = def.width * 0.5 + footMargin;
    const halfD = def.depth * 0.5 + footMargin;
    if (Math.abs(player.x - rt.x) <= halfW && Math.abs(player.z - rt.z) <= halfD) {
      const topY = rt.y;
      if (player.vy <= 0.5 && prevY >= topY - stepSnap && player.y <= topY + 0.16) {
        if (!bestHit || topY > bestHit.topY) {
          bestHit = { id: rt.id, topY, slabRt: rt, slabDef: def };
        }
      }
    }
  }

  return bestHit;
}

function resolveSlabSideWalls(
  state: SimulationState,
  player: PlayerState,
  slabDefMap: Map<string, SlabDefinition>
): void {
  const r = PLAYER_RADIUS * 0.85;
  for (let i = 0; i < state.slabs.length; i++) {
    const rt = state.slabs[i];
    if (rt.sinkPhase === 'sunk' || rt.y <= 0.15) continue;
    const def = slabDefMap.get(rt.id);
    if (!def) continue;

    // Only collide horizontally if player's feet are genuinely below the top lip
    if (player.y >= rt.y - 0.24 || player.y + PLAYER_HEIGHT <= rt.y - def.height) continue;

    const halfW = def.width * 0.5 + r;
    const halfD = def.depth * 0.5 + r;
    const dx = player.x - rt.x;
    const dz = player.z - rt.z;

    if (Math.abs(dx) < halfW && Math.abs(dz) < halfD) {
      const penX = halfW - Math.abs(dx);
      const penZ = halfD - Math.abs(dz);
      if (penX < penZ) {
        player.x += dx >= 0 ? penX : -penX;
        player.vx = 0;
      } else {
        player.z += dz >= 0 ? penZ : -penZ;
        player.vz = 0;
      }
    }
  }
}

function tickPlayerHealth(player: PlayerState, dt: number): void {
  player.sinceHurt += dt;
  player.hurtGrace = Math.max(0, player.hurtGrace - dt);
  player.harpoonCooldown = Math.max(0, player.harpoonCooldown - dt);
  player.switchTimer = Math.max(0, player.switchTimer - dt);
  // magazine empty: reload (a successful hunt puts you in a rhythm: reloads go faster)
  if (player.reloadTimer > 0) {
    player.reloadTimer -= dt * (player.huntBuff > 0 ? HUNT_BUFF_RATE : 1);
    if (player.reloadTimer <= 0) {
      player.reloadTimer = 0;
      player.ammo = MAG_SIZE;
    }
  }
  player.huntBuff = Math.max(0, player.huntBuff - dt);
  if (player.sinceHurt >= HEALTH_REGEN_DELAY && player.health < PLAYER_MAX_HEALTH) {
    player.health = Math.min(PLAYER_MAX_HEALTH, player.health + HEALTH_REGEN_RATE * dt);
  }
}

/** Applies a lake-monster wound. Returns true if it was fatal. Grace frames absorb repeat hits. */
function woundPlayer(player: PlayerState): boolean {
  if (player.hurtGrace > 0) return false;
  player.health = Math.max(0, player.health - MONSTER_DAMAGE);
  player.sinceHurt = 0;
  player.hurtGrace = HURT_GRACE;
  return player.health <= 0;
}

export function getSerpent(state: SimulationState): MonsterState | null {
  for (const m of state.monsters) if (m.kind === 'serpent') return m;
  return null;
}

export function serpentIsUp(m: MonsterState): boolean {
  return m.mode === 'rising' || m.mode === 'watching' || m.mode === 'sinking';
}

/** Whether the serpent would take this player for `cause` right now. */
export function serpentWouldSeize(state: SimulationState, player: PlayerState, cause: 'water' | 'harpoon'): boolean {
  const m = getSerpent(state);
  if (!m || (state.phase !== 'playing' && state.phase !== 'finishing')) return false;
  if (m.mode === 'striking' || m.mode === 'devouring') return false;
  const up = serpentIsUp(m);
  const range =
    cause === 'water'
      ? up
        ? SERPENT_WATER_RANGE_UP
        : SERPENT_WATER_RANGE
      : up
        ? SERPENT_PROVOKE_RANGE_UP
        : SERPENT_PROVOKE_RANGE;
  return Math.hypot(m.x - player.x, m.z - player.z) <= range;
}

/** Provoked: the serpent lunges at `player` and there is no escape. */
function serpentSeize(state: SimulationState, player: PlayerState): void {
  const m = getSerpent(state)!;
  const fromX = m.x;
  const fromY = m.y;
  const fromZ = m.z;
  m.mode = 'striking';
  m.targetPlayerId = player.id;
  m.actionTimer = SERPENT_STRIKE_TIME;
  m.strikeX = player.x;
  m.strikeY = Math.max(0, player.y);
  m.strikeZ = player.z;
  m.rise = 1;
  m.gripSlabId = null;
  m.jawOpen = 1;
  m.yaw = Math.atan2(player.x - m.x, player.z - m.z);

  player.status = 'catching';
  player.catchTimer = SERPENT_STRIKE_TIME + SERPENT_DEVOUR_TIME;
  player.health = 0;
  player.grounded = false;
  player.standingSlabId = null;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  player.deaths += 1;

  state.events.push({
    type: 'serpent_strike',
    monsterId: m.id,
    playerId: player.id,
    x: player.x,
    y: player.y,
    z: player.z,
    tx: fromX,
    ty: fromY,
    tz: fromZ,
  });
}

function handleWaterContact(state: SimulationState, player: PlayerState): void {
  if (serpentWouldSeize(state, player, 'water')) {
    serpentSeize(state, player);
    return;
  }
  const hadGrace = player.hurtGrace > 0;
  if (woundPlayer(player)) {
    triggerWaterMonsterCatch(state, player);
    return;
  }
  spitOutPlayer(state, player, hadGrace);
}

/** A lake monster bites and flings the player back onto the nearest safe footing behind them. */
function spitOutPlayer(state: SimulationState, player: PlayerState, noDamage: boolean): void {
  const wx = player.x;
  const wz = player.z;
  let best: { x: number; y: number; z: number } | null = null;
  let bestScore = Infinity;
  for (let i = 0; i < state.slabs.length; i++) {
    const rt = state.slabs[i];
    const def = state.map.slabs[i];
    if (rt.sinkPhase !== 'idle' || rt.permanentlySunk || rt.y <= 0.08) continue;
    const hw = Math.max(0, def.width * 0.5 - 0.45);
    const hd = Math.max(0, def.depth * 0.5 - 0.45);
    const px = clamp(wx, rt.x - hw, rt.x + hw);
    const pz = clamp(wz, rt.z - hd, rt.z + hd);
    // Prefer footing behind you: no skipping ahead by diving in
    const score = Math.hypot(px - wx, pz - wz) + (rt.z > wz + 0.5 ? 25 : 0);
    if (score < bestScore) {
      bestScore = score;
      best = { x: px, y: rt.y, z: pz };
    }
  }
  if (!state.startShoreSubmerged) {
    const sx = clamp(wx, -state.map.lakeWidth * 0.5 + 1, state.map.lakeWidth * 0.5 - 1);
    const score = Math.hypot(sx - wx, 1 - wz);
    if (score < bestScore) {
      bestScore = score;
      best = { x: sx, y: state.map.shoreHeight, z: 1 };
    }
  }
  if (!best) best = { x: player.checkpointX, y: player.checkpointY, z: player.checkpointZ };

  // The nearest lake monster gets the credit
  let biter: MonsterState | null = null;
  let bd = Infinity;
  for (const m of state.monsters) {
    if (m.kind === 'serpent' || m.mode === 'stunned') continue;
    const d = Math.hypot(m.x - wx, m.z - wz);
    if (d < bd) {
      bd = d;
      biter = m;
    }
  }
  if (biter && biter.mode === 'patrol') {
    biter.x = wx - Math.sin(biter.yaw) * 1.2;
    biter.z = wz - Math.cos(biter.yaw) * 1.2;
    biter.mode = 'chomping';
    biter.actionTimer = 0.4;
    biter.jawOpen = 0.1;
  }

  player.x = best.x;
  player.y = best.y + 0.12;
  player.z = best.z;
  player.vx = 0;
  player.vy = 3.2;
  player.vz = 0;
  player.grounded = false;
  player.standingSlabId = null;
  player.coyoteTimer = 0;
  player.stunTimer = 0.45;

  state.events.push({
    type: 'monster_bite',
    playerId: player.id,
    monsterId: biter?.id,
    dir: noDamage ? 0 : 1,
    x: wx,
    y: 0,
    z: wz,
    tx: best.x,
    ty: best.y,
    tz: best.z,
  });
}

export function triggerWaterMonsterCatch(state: SimulationState, player: PlayerState): void {
  player.status = 'catching';
  player.catchTimer = CATCH_DURATION;
  player.grounded = false;
  player.standingSlabId = null;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  player.y = -0.06;
  player.deaths += 1;

  // Summon nearest monster immediately
  let chosen: MonsterState | null = null;
  let bestDist = Infinity;
  for (const m of state.monsters) {
    const d = Math.hypot(m.x - player.x, m.z - player.z);
    if (m.kind === 'serpent' || m.mode === 'stunned') continue;
    const penalty = m.mode === 'patrol' ? 0 : 12;
    if (d + penalty < bestDist) {
      bestDist = d + penalty;
      chosen = m;
    }
  }

  if (chosen) {
    chosen.mode = 'surging';
    chosen.targetPlayerId = player.id;
    chosen.actionTimer = CATCH_DURATION;
    chosen.jawOpen = 1;
  }

  state.events.push({
    type: 'water_catch',
    playerId: player.id,
    monsterId: chosen?.id,
    x: player.x,
    y: 0,
    z: player.z,
  });
}

function respawnPlayer(state: SimulationState, player: PlayerState): void {
  breakCombo(player);
  // never respawn behind the leviathan: move up to the nearest checkpoint island ahead of it
  const bossZ = bossZAt(state);
  if (bossZ !== null && player.checkpointZ < bossZ + 8) {
    let best: SlabRuntimeState | null = null;
    let bestScore = Infinity;
    for (let i = 0; i < state.slabs.length; i++) {
      if (state.map.slabs[i].type !== 'checkpoint') continue;
      const rt = state.slabs[i];
      if (rt.z < bossZ + 8) continue;
      const score = (rt.z - bossZ) + Math.abs(rt.x - player.x) * 0.5;
      if (score < bestScore) {
        bestScore = score;
        best = rt;
      }
    }
    if (best) {
      player.checkpointX = best.x;
      player.checkpointY = best.y;
      player.checkpointZ = best.z;
    }
  }
  const jitter = ((player.deaths % 3) - 1) * 0.85;
  player.x = player.checkpointX + jitter;
  player.y = player.checkpointY + 0.15;
  player.z = player.checkpointZ;
  player.vx = 0;
  player.vy = 0;
  player.vz = 0;
  player.grounded = true;
  player.standingSlabId = player.checkpointIndex > 0 ? null : 'start_shore';
  player.status = 'alive';
  player.swimming = false;
  player.stunTimer = 0;
  player.catchTimer = 0;
  player.respawnTimer = 0;
  player.health = PLAYER_MAX_HEALTH;
  player.sinceHurt = 99;
  player.hurtGrace = HURT_GRACE;

  state.events.push({
    type: 'respawn',
    playerId: player.id,
    x: player.x,
    y: player.y,
    z: player.z,
  });
}

function resolvePlayerCollisions(state: SimulationState): void {
  const minDist = PLAYER_RADIUS * 2;
  for (let i = 0; i < state.players.length; i++) {
    const a = state.players[i];
    if (a.status !== 'alive') continue;
    for (let j = i + 1; j < state.players.length; j++) {
      const b = state.players[j];
      if (b.status !== 'alive') continue;
      if (Math.abs(a.y - b.y) > 1.35) continue;

      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.0001 && dist < minDist) {
        const overlap = (minDist - dist) * 0.5;
        const nx = dx / dist;
        const nz = dz / dist;
        a.x -= nx * overlap;
        a.z -= nz * overlap;
        b.x += nx * overlap;
        b.z += nz * overlap;
      }
    }
  }
}

function processShoves(state: SimulationState, inputsByPlayerId: Map<string, PlayerInput>): void {
  if (state.mode === 'coop') return; // Friendly space in Co-op

  for (const attacker of state.players) {
    if (attacker.status !== 'alive') continue;
    const input = inputsByPlayerId.get(attacker.id);
    if (!input?.shove || attacker.shoveCooldown > 0 || attacker.stunTimer > 0) continue;

    attacker.shoveCooldown = SHOVE_COOLDOWN;
    attacker.shoveAnimTimer = 0.28;

    const fwdX = Math.sin(attacker.yaw);
    const fwdZ = Math.cos(attacker.yaw);

    let hitAny = false;
    for (const target of state.players) {
      if (target.id === attacker.id || target.status !== 'alive') continue;
      if (Math.abs(target.y - attacker.y) > 1.3) continue;

      const dx = target.x - attacker.x;
      const dz = target.z - attacker.z;
      const dist = Math.hypot(dx, dz);
      if (dist > SHOVE_RANGE || dist < 0.001) continue;

      const dot = (dx / dist) * fwdX + (dz / dist) * fwdZ;
      if (dot < 0.35) continue; // ~70 deg cone

      target.vx += (dx / dist) * SHOVE_IMPULSE;
      target.vz += (dz / dist) * SHOVE_IMPULSE;
      target.vy = Math.max(target.vy, 2.4);
      target.grounded = false;
      target.standingSlabId = null;
      target.stunTimer = 0.35;
      attacker.shovesLanded += 1;
      hitAny = true;

      state.events.push({
        type: 'shove',
        playerId: attacker.id,
        targetId: target.id,
        x: target.x,
        y: target.y + 0.8,
        z: target.z,
      });
    }

    if (!hitAny) {
      state.events.push({
        type: 'shove',
        playerId: attacker.id,
        x: attacker.x + fwdX * 0.8,
        y: attacker.y + 0.8,
        z: attacker.z + fwdZ * 0.8,
      });
    }
  }
}

/** Can this creature be shot right now? */
export function isHuntable(m: MonsterState): boolean {
  if (m.kind === 'serpent') return false;
  if (m.kind === 'beast') return m.mode !== 'lurking' && m.mode !== 'rising' && m.mode !== 'sinking' && m.mode !== 'stunned';
  if (m.kind === 'fish') return m.mode !== 'stunned';
  if (m.mode === 'stunned') return m.kind === 'tallman' || m.kind === 'grinner'; // keep hitting a stunned giant to floor it
  if ((m.kind === 'tallman' || m.kind === 'grinner') && (m.mode === 'grabbing' || m.mode === 'devouring')) return false;
  return true;
}

/** A creature's body for hit tests: an upright capsule (shared by the client's crosshair ray). */
export interface HitShape {
  x: number;
  z: number;
  y0: number;
  y1: number;
  r: number;
}

export function creatureHitShape(m: MonsterState): HitShape {
  switch (m.kind) {
    case 'tallman':
      return { x: m.x, z: m.z, y0: 0, y1: TALLMAN_HEIGHT * (1 - TALLMAN_SUBMERGE), r: 1.4 };
    case 'grinner':
      return { x: m.x, z: m.z, y0: 0, y1: Math.max(0.8, m.y + GRINNER_HEIGHT), r: 1.7 };
    case 'beast':
      return { x: m.x, z: m.z, y0: -1, y1: m.y + 3.5, r: 3.4 };
    case 'fish':
      return { x: m.x, z: m.z, y0: m.y - 0.5, y1: m.y + 0.5, r: 0.75 };
    default:
      return { x: m.x, z: m.z, y0: m.y - 0.6, y1: m.y + 1.2, r: 1.2 };
  }
}

/**
 * How close a ray (origin o, unit direction d, length maxT) passes to a hit shape:
 * `dist` is the gap to the capsule's axis, `t` how far along the ray that happens.
 */
export function rayToShape(o: [number, number, number], d: [number, number, number], maxT: number, s: HitShape): { t: number; dist: number } {
  const hx = d[0];
  const hz = d[2];
  const h2 = hx * hx + hz * hz;
  let t = h2 > 1e-6 ? ((s.x - o[0]) * hx + (s.z - o[2]) * hz) / h2 : 0;
  t = clamp(t, 0, maxT);
  const px = o[0] + hx * t;
  const py = o[1] + d[1] * t;
  const pz = o[2] + hz * t;
  const horiz = Math.hypot(px - s.x, pz - s.z);
  const vert = py < s.y0 ? s.y0 - py : py > s.y1 ? py - s.y1 : 0;
  return { t, dist: Math.hypot(horiz, vert) };
}

function aimHeight(m: MonsterState): number {
  const s = creatureHitShape(m);
  return m.kind === 'tallman' ? TALLMAN_HEIGHT * 0.45 : m.kind === 'grinner' ? THREE_LERP(0.6, m.y + GRINNER_SCALE * 2.2, m.rise ?? 0) : (s.y0 + s.y1) * 0.5;
}

/** Leviathan in reach of this shot? (it is behind the runners, along -Z) */
function leviathanInReach(state: SimulationState, p: PlayerState, w: WeaponSpec, fwdZ: number): boolean {
  const z = bossZAt(state);
  if (z === null || state.elapsed < (state.bossSince ?? 0) + BOSS_RISE_DELAY * 0.5) return false;
  const dist = p.z - z;
  if (dist > w.range + 8) return false;
  return w.pattern === 'area' || -fwdZ >= Math.min(0.4, w.cone);
}

/** How far off the crosshair line a single-target shot may pass and still connect (aim forgiveness) */
const AIM_SLACK: Record<string, number> = { harpoon: 0.6, spear: 0.35, assault: 0.5 };

/** The weapons a player carries: their unlocked ones (always including the one they start with) */
function arsenalOf(cfg: PlayerInitConfig): string[] {
  const start = weaponOf(cfg.weapon).id;
  const list = new Set((cfg.weapons ?? []).map((w) => weaponOf(w).id));
  list.add(start);
  return WEAPON_ORDER.filter((w) => list.has(w));
}

/** Put the weapon in hand away (keeping its magazine) and draw another */
function switchWeapon(state: SimulationState, p: PlayerState, to: string): void {
  const next = weaponOf(to).id;
  if (next === p.weapon || !(p.arsenal ?? [p.weapon]).includes(next)) return;
  const from = WEAPON_ORDER.indexOf(weaponOf(p.weapon).id);
  const into = WEAPON_ORDER.indexOf(next);
  p.mags[from] = p.ammo;
  p.weapon = next;
  p.ammo = p.mags[into] ?? MAG_SIZE;
  // a reload doesn't carry over: an empty weapon starts reloading as it comes out
  p.reloadTimer = p.ammo <= 0 ? RELOAD_TIME : 0;
  p.switchTimer = SWITCH_TIME;
  p.harpoonCooldown = Math.max(p.harpoonCooldown, SWITCH_TIME);
  state.events.push({ type: 'weapon_switch', playerId: p.id, weapon: next, x: p.x, y: p.y, z: p.z });
}

function processWeapons(state: SimulationState, inputsByPlayerId: Map<string, PlayerInput>): void {
  for (const shooter of state.players) {
    if (shooter.status !== 'alive') continue;
    const input = inputsByPlayerId.get(shooter.id);
    if (input?.weapon && input.weapon !== shooter.weapon) switchWeapon(state, shooter, input.weapon);
    if (!input?.harpoon || shooter.harpoonCooldown > 0 || shooter.stunTimer > 0) continue;
    if (shooter.reloadTimer > 0 || shooter.ammo <= 0) continue;
    const w = weaponOf(shooter.weapon);
    shooter.harpoonCooldown = w.cooldown;
    shooter.ammo -= 1;
    if (shooter.ammo <= 0) {
      shooter.ammo = 0;
      shooter.reloadTimer = RELOAD_TIME;
      state.events.push({ type: 'reload', playerId: shooter.id, x: shooter.x, y: shooter.y, z: shooter.z });
    }

    // The shot leaves from the weapon (chest height) toward the crosshair's aim point.
    // Without one (an old client), it flies level along the facing.
    const o: [number, number, number] = [shooter.x, shooter.y + 1.35, shooter.z];
    let d: [number, number, number] = [Math.sin(input.yaw), 0, Math.cos(input.yaw)];
    let aimDist = w.range;
    const aim = input.aim;
    const aimed = !!aim && aim.length === 3 && aim.every(Number.isFinite);
    if (aimed) {
      const v: [number, number, number] = [aim[0] - o[0], aim[1] - o[1], aim[2] - o[2]];
      const len = Math.hypot(v[0], v[1], v[2]);
      if (len > 0.3) {
        d = [v[0] / len, v[1] / len, v[2] / len];
        aimDist = len;
      }
    }
    const hl = Math.hypot(d[0], d[2]) || 1;
    const fwdX = d[0] / hl;
    const fwdZ = d[2] / hl;
    const ox = o[0] + fwdX * 0.4;
    const oy = o[1];
    const oz = o[2] + fwdZ * 0.4;
    const shot = (tx: number, ty: number, tz: number, monsterId?: string) =>
      state.events.push({ type: 'harpoon', weapon: w.id, playerId: shooter.id, monsterId, x: ox, y: oy, z: oz, tx, ty, tz });
    // where a miss ends: the aim point, or the end of the weapon's range along the line
    const reach = Math.min(aimDist, w.range);
    const missX = o[0] + d[0] * reach;
    // hip-fire lobs down onto the water ahead; an aimed shot flies to the aim point
    const missY = aimed ? Math.max(0, o[1] + d[1] * reach) : 0;
    const missZ = o[2] + d[2] * reach;

    if (w.pattern === 'throw') {
      const half = state.map.lakeWidth * 0.5 - 2;
      const bx = clamp(o[0] + fwdX * reach, -half, half);
      const bz = clamp(o[2] + fwdZ * reach, 4, state.map.courseLength - 4);
      state.baits.push({ x: bx, z: bz, until: state.elapsed + BAIT_TIME, owner: shooter.id });
      shot(bx, 0, bz);
      state.events.push({ type: 'bait', playerId: shooter.id, dir: BAIT_TIME, x: bx, y: 0, z: bz });
      continue;
    }

    // Who gets hit
    const targets: MonsterState[] = [];
    let best: MonsterState | null = null;
    let bestT = Infinity;
    for (const m of state.monsters) {
      if (!isHuntable(m)) continue;
      const s = creatureHitShape(m);
      const dx = m.x - o[0];
      const dz = m.z - o[2];
      const flat = Math.hypot(dx, dz);
      if (flat > w.range + s.r || flat < 0.01) continue;
      if (w.pattern === 'area') {
        targets.push(m);
      } else if (w.pattern === 'cone') {
        // spread: every creature whose body sits inside the cone around the aim line
        const cy = clamp(o[1] + d[1] * flat, s.y0, s.y1);
        const vy = cy - o[1];
        const len = Math.hypot(dx, vy, dz);
        const dot = (dx * d[0] + vy * d[1] + dz * d[2]) / len;
        if (dot >= w.cone || flat < 2.5) targets.push(m);
      } else if (aimed) {
        // aimed: the first creature the line from the weapon through the crosshair passes through
        const hit = rayToShape(o, d, w.range + s.r, s);
        if (hit.dist <= s.r + (AIM_SLACK[w.id] ?? 0.5) && hit.t < bestT) {
          bestT = hit.t;
          best = m;
        }
      } else {
        // hip-fire: the creature you're facing (inside the weapon's cone), nearest first
        const dot = (dx / flat) * fwdX + (dz / flat) * fwdZ;
        if (dot < w.cone && flat > 4) continue;
        const score = flat * (2 - dot);
        if (score < bestT) {
          bestT = score;
          best = m;
        }
      }
    }
    if (best) targets.push(best);

    for (const m of targets) {
      for (let k = 0; k < Math.max(1, w.pattern === 'single' ? w.tracers : 1); k++) shot(m.x, aimHeight(m), m.z, m.id);
      hitCreature(state, shooter, m, w);
    }
    const hitBoss = leviathanInReach(state, shooter, w, fwdZ);
    if (hitBoss) {
      const z = bossZAt(state)!;
      shot(shooter.x, 6, z - 4);
      hitLeviathan(state, shooter, w);
    }
    if (!targets.length && !hitBoss) {
      // a miss still flies to where you aimed: a flare lights up the sky, the rest splash down
      if (w.pattern === 'area') shot(shooter.x, 14, shooter.z);
      else for (let k = 0; k < w.tracers; k++) shot(missX, missY, missZ);
    }

    // The splash and the blood carry. Something far bigger notices.
    if (serpentWouldSeize(state, shooter, 'harpoon')) serpentSeize(state, shooter);
  }
}

function payBounty(state: SimulationState, p: PlayerState, points: number, m: MonsterState | null, heal = true): void {
  p.bounty += points;
  if (heal) {
    p.health = Math.min(PLAYER_MAX_HEALTH, p.health + HUNT_HEAL);
    p.huntBuff = HUNT_BUFF;
  }
  state.events.push({ type: 'bounty', playerId: p.id, monsterId: m?.id, dir: points, x: m?.x ?? p.x, y: 0, z: m?.z ?? p.z });
}

function hitCreature(state: SimulationState, p: PlayerState, m: MonsterState, w: WeaponSpec): void {
  if (m.kind === 'fish') {
    m.mode = 'stunned';
    m.actionTimer = 25;
    state.events.push({ type: 'creature', playerId: p.id, monsterId: m.id, x: m.x, y: 0, z: m.z });
    payBounty(state, p, BOUNTY.creature, m, false);
    return;
  }
  if (m.kind === 'beast') {
    m.hp = (m.hp ?? 0) + w.damage;
    // it flinches: a slam being wound up is broken off
    if (m.mode === 'stalking') {
      m.mode = 'patrol';
      m.strikeCooldown = 2.5;
    }
    if (m.hp >= BEAST_HP) {
      m.mode = 'stunned';
      m.actionTimer = 9999;
      payBounty(state, p, BOUNTY.beast, m);
      state.events.push({ type: 'beast_down', playerId: p.id, monsterId: m.id, x: m.x, y: 0, z: m.z });
    }
    return;
  }
  // tall men, grinners, lake monsters: stun, and enough damage in a short time floors a giant
  const fresh = m.mode !== 'stunned';
  m.hp = (m.hp ?? 0) + w.damage;
  m.mode = 'stunned';
  m.actionTimer = Math.max(fresh ? 0 : m.actionTimer, w.stun);
  m.targetPlayerId = null;
  m.jawOpen = 0.6;
  const giant = m.kind === 'tallman' || m.kind === 'grinner';
  if (giant && m.hp >= TALLMAN_TAKEDOWN_HP) {
    m.hp = 0;
    m.actionTimer = TAKEDOWN_DOWN_TIME;
    payBounty(state, p, BOUNTY.takedown, m);
    state.events.push({ type: 'takedown', playerId: p.id, monsterId: m.id, x: m.x, y: 0, z: m.z });
    return;
  }
  if (fresh) payBounty(state, p, m.kind === 'tallman' ? BOUNTY_TALLMAN : m.kind === 'grinner' ? BOUNTY_GRINNER : BOUNTY_MONSTER, m);
}

function hitLeviathan(state: SimulationState, p: PlayerState, w: WeaponSpec): void {
  state.bossHp += w.damage;
  p.bossDamage += w.damage;
  if (w.id === 'flare') {
    // blinded for a few seconds, but it gets used to the light: no flare-locking it forever
    if (state.elapsed >= state.bossStallUntil + FLARE_STALL_RECOVERY) state.bossStallUntil = state.elapsed + FLARE_STALL;
  } else {
    state.bossStallUntil = Math.max(state.bossStallUntil, state.elapsed + LEVIATHAN_HIT_STALL);
  }
  const z = bossZAt(state) ?? 0;
  state.events.push({ type: 'boss_hit', playerId: p.id, dir: w.damage, x: p.x, y: 0, z });
  if (state.bossHp >= LEVIATHAN_HP) {
    state.bossDown = true;
    // everyone who fought it shares the glory; the final blow earns the most
    for (const q of state.players) if (q.bossDamage > 0 && q.id !== p.id) payBounty(state, q, BOUNTY.leviathanShare, null, false);
    payBounty(state, p, BOUNTY.leviathanFinal, null);
    state.events.push({ type: 'boss_repelled', playerId: p.id, x: 0, y: 0, z });
  }
}

// --- Lake creatures and the legendary beast ------------------------------------

const CREATURE_COUNT = 16;

/** Glowing fish shoals in open water beside the routes: quick, harmless bounty. */
function createCreatures(map: MapDefinition): MonsterState[] {
  const rng = new SeededRng(map.seed + 515);
  const lake = map.slabs.filter((s) => s.type !== 'checkpoint');
  const out: MonsterState[] = [];
  for (let i = 0; i < CREATURE_COUNT && lake.length; i++) {
    const s = lake[Math.floor(rng.next() * lake.length)];
    const side = rng.next() < 0.5 ? -1 : 1;
    const x = s.x + side * (s.width * 0.5 + rng.range(2.2, 3.6));
    const z = s.z + rng.range(-1.5, 1.5);
    out.push({
      id: `fish-${i}`, kind: 'fish', homeX: x, homeZ: z, x, y: -0.25, z, yaw: 0,
      patrolRadiusX: rng.range(1.2, 2.2), patrolRadiusZ: rng.range(0.8, 1.6), patrolSpeed: rng.range(0.9, 1.5),
      patrolPhase: rng.range(0, Math.PI * 2), mode: 'patrol', targetPlayerId: null, actionTimer: 0, jawOpen: 0,
      strikeX: x, strikeY: 0, strikeZ: z, strikeWindup: 0, strikeCooldown: 0,
    });
  }
  return out;
}

function updateCreature(state: SimulationState, m: MonsterState, dt: number): void {
  if (m.mode === 'stunned') {
    m.actionTimer -= dt;
    m.y = THREE_LERP(m.y, -2.5, Math.min(1, dt * 1.5));
    if (m.actionTimer <= 0) {
      // a new shoal turns up somewhere else
      const lake = state.map.slabs;
      const s = lake[Math.floor(hash01(state.tick * 0.17 + m.patrolPhase * 13.1) * lake.length)];
      m.homeX = s.x + (hash01(state.tick + 3.3) < 0.5 ? -1 : 1) * (s.width * 0.5 + 2.8);
      m.homeZ = s.z;
      m.mode = 'patrol';
    }
    return;
  }
  m.patrolPhase += dt * m.patrolSpeed;
  const px = m.x;
  const pz = m.z;
  m.x = m.homeX + Math.cos(m.patrolPhase) * m.patrolRadiusX;
  m.z = m.homeZ + Math.sin(m.patrolPhase) * m.patrolRadiusZ;
  m.y = THREE_LERP(m.y, -0.25, Math.min(1, dt * 2));
  if (Math.abs(m.x - px) + Math.abs(m.z - pz) > 1e-4) m.yaw = Math.atan2(m.x - px, m.z - pz);
}

const BEAST_LIFE = 95;
const BEAST_SLAM_RADIUS = 3.4;
const BEAST_WINDUP = 1.6;

/** One legendary beast per match: it surfaces partway through, near the leaders. */
function createBeast(map: MapDefinition): MonsterState {
  const rise = 65 + hash01(map.seed * 0.71) * 35;
  return {
    id: 'beast', kind: 'beast', homeX: 0, homeZ: map.courseLength * 0.5, x: 0, y: -12, z: map.courseLength * 0.5, yaw: 0,
    patrolRadiusX: 0, patrolRadiusZ: 0, patrolSpeed: 0, patrolPhase: 0, mode: 'lurking', targetPlayerId: null,
    actionTimer: rise, jawOpen: 0, strikeX: 0, strikeY: 0, strikeZ: 0, strikeWindup: BEAST_WINDUP, strikeCooldown: 5,
    hp: 0, life: BEAST_LIFE,
  };
}

function updateBeast(state: SimulationState, m: MonsterState, dt: number, canAct: boolean): void {
  const leader = state.players
    .filter((p) => p.status === 'alive')
    .sort((a, b) => b.z - a.z)[0];
  switch (m.mode) {
    case 'lurking':
      if (!canAct) return;
      m.actionTimer -= dt;
      if (m.actionTimer <= 0 && leader) {
        const side = hash01(state.tick * 0.013) < 0.5 ? -1 : 1;
        const half = state.map.lakeWidth * 0.5 - 6;
        m.x = clamp(leader.x + side * 12, -half, half);
        m.z = clamp(leader.z + 10, 8, state.map.courseLength - 8);
        m.mode = 'rising';
        m.actionTimer = 2.5;
        state.events.push({ type: 'beast_rise', monsterId: m.id, x: m.x, y: 0, z: m.z });
      } else if (m.actionTimer <= 0) {
        m.actionTimer = 5;
      }
      return;
    case 'rising':
      m.actionTimer -= dt;
      m.y = THREE_LERP(m.y, 0, Math.min(1, dt * 1.8));
      if (m.actionTimer <= 0) {
        m.mode = 'patrol';
        m.strikeCooldown = 4;
      }
      return;
    case 'sinking':
    case 'stunned':
      // gone under: slain, or tired of the hunt
      m.y = THREE_LERP(m.y, -12, Math.min(1, dt * 0.8));
      return;
    case 'stalking': {
      m.actionTimer -= dt;
      turnToward(m, Math.atan2(m.strikeX - m.x, m.strikeZ - m.z), dt * 4);
      if (m.actionTimer <= 0) {
        // the slam: everyone near the mark is thrown off their feet
        for (const p of state.players) {
          if (p.status !== 'alive' || p.swimming) continue;
          const dx = p.x - m.strikeX;
          const dz = p.z - m.strikeZ;
          const d = Math.hypot(dx, dz);
          if (d > BEAST_SLAM_RADIUS || p.y > m.strikeY + 1.4) {
            if (d < BEAST_SLAM_RADIUS + 2.5 && p.id === m.targetPlayerId) closeCall(state, p, 3);
            continue;
          }
          const nx = d > 0.05 ? dx / d : 1;
          const nz = d > 0.05 ? dz / d : 0;
          p.vx += nx * 8;
          p.vz += nz * 8;
          p.vy = Math.max(p.vy, 6);
          p.grounded = false;
          p.standingSlabId = null;
          p.stunTimer = Math.max(p.stunTimer, 0.5);
          state.events.push({ type: 'monster_hit', monsterId: m.id, targetId: p.id, playerId: p.id, dir: 0, x: p.x, y: p.y, z: p.z });
        }
        state.events.push({ type: 'monster_strike', monsterId: m.id, x: m.strikeX, y: m.strikeY, z: m.strikeZ });
        m.mode = 'patrol';
        m.strikeCooldown = 6;
      }
      return;
    }
    default: {
      m.life = (m.life ?? BEAST_LIFE) - dt;
      if (m.life <= 0) {
        m.mode = 'sinking';
        return;
      }
      if (!leader) return;
      // keep pace beside the leaders, out in the water
      const half = state.map.lakeWidth * 0.5 - 6;
      const side = m.x >= leader.x ? 1 : -1;
      const tx = clamp(leader.x + side * 11, -half, half);
      const tz = clamp(leader.z + 3, 8, state.map.courseLength - 8);
      const dx = tx - m.x;
      const dz = tz - m.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.5) {
        const sp = Math.min(d, (d > 20 ? 14 : 6) * dt);
        m.x += (dx / d) * sp;
        m.z += (dz / d) * sp;
        turnToward(m, Math.atan2(dx, dz), dt * 2);
      }
      if (!canAct) return;
      m.strikeCooldown -= dt;
      if (m.strikeCooldown <= 0) {
        // mark someone standing on a slab within reach
        const victim = state.players.find(
          (p) => p.status === 'alive' && p.grounded && !p.swimming && Math.hypot(p.x - m.x, p.z - m.z) < 22
        );
        if (victim) {
          m.mode = 'stalking';
          m.actionTimer = BEAST_WINDUP;
          m.strikeWindup = BEAST_WINDUP;
          m.strikeX = victim.x;
          m.strikeY = victim.y;
          m.strikeZ = victim.z;
          m.targetPlayerId = victim.id;
        } else m.strikeCooldown = 1.5;
      }
    }
  }
}

function isStrikeableSlab(state: SimulationState, slabId: string | null): boolean {
  if (!slabId || slabId === 'start_shore' || slabId === 'finish_shore') return false;
  const def = state.map.slabs.find((s) => s.id === slabId);
  return !!def && def.type !== 'checkpoint';
}

function findStrikeVictim(state: SimulationState, m: MonsterState): PlayerState | null {
  let best: PlayerState | null = null;
  let bestDist = STRIKE_HUNT_RANGE;
  for (const p of state.players) {
    if (p.status !== 'alive' || !p.grounded) continue;
    if (!isStrikeableSlab(state, p.standingSlabId)) continue;
    // One hunter per player at a time keeps it readable & fair
    if (state.monsters.some((o) => o !== m && (o.mode === 'stalking' || o.mode === 'lunging') && o.targetPlayerId === p.id)) {
      continue;
    }
    const d = Math.hypot(p.x - m.x, p.z - m.z);
    if (d < bestDist) {
      bestDist = d;
      best = p;
    }
  }
  return best;
}

function resolveMonsterStrike(state: SimulationState, m: MonsterState): void {
  state.events.push({
    type: 'monster_strike',
    monsterId: m.id,
    playerId: m.targetPlayerId ?? undefined,
    x: m.strikeX,
    y: m.strikeY,
    z: m.strikeZ,
  });

  for (const p of state.players) {
    if (p.status !== 'alive') continue;
    const dx = p.x - m.strikeX;
    const dz = p.z - m.strikeZ;
    if (Math.hypot(dx, dz) > STRIKE_RADIUS) continue;
    if (p.y > m.strikeY + STRIKE_DODGE_HEIGHT || p.y < m.strikeY - 1.2) continue;

    // Knock the player away from the breaching monster
    let kx = p.x - m.x;
    let kz = p.z - m.z;
    let kl = Math.hypot(kx, kz);
    if (kl < 0.05) {
      kx = dx;
      kz = dz;
      kl = Math.hypot(kx, kz);
    }
    if (kl < 0.05) {
      kx = 0;
      kz = 1;
      kl = 1;
    }
    p.vx = (kx / kl) * STRIKE_KNOCKBACK;
    p.vz = (kz / kl) * STRIKE_KNOCKBACK;
    p.vy = STRIKE_LIFT;
    p.grounded = false;
    p.standingSlabId = null;
    p.coyoteTimer = 0;
    p.stunTimer = 0.55;
    const hadGrace = p.hurtGrace > 0;
    const fatal = woundPlayer(p);

    state.events.push({
      type: 'monster_hit',
      dir: hadGrace ? 0 : 1,
      monsterId: m.id,
      playerId: m.targetPlayerId ?? undefined,
      targetId: p.id,
      x: p.x,
      y: p.y + 0.6,
      z: p.z,
    });
    if (fatal) triggerWaterMonsterCatch(state, p);
  }
}

function updateMonsters(state: SimulationState, dt: number): void {
  const waveSpeedBoost = state.mode === 'last_survivor' ? 1 + state.wave * 0.14 : 1;
  const canStrike = state.phase === 'playing' || state.phase === 'finishing';

  for (let mi = 0; mi < state.monsters.length; mi++) {
    const m = state.monsters[mi];
    if (m.kind === 'serpent') {
      updateSerpent(state, m, dt, canStrike);
      continue;
    }
    if (m.kind === 'fish') {
      updateCreature(state, m, dt);
      continue;
    }
    if (m.kind === 'beast') {
      updateBeast(state, m, dt, canStrike);
      continue;
    }
    if (m.hp) m.hp = Math.max(0, m.hp - dt * (TALLMAN_TAKEDOWN_HP / TAKEDOWN_WINDOW));
    if (m.kind === 'tallman') {
      updateTallMan(state, m, dt, canStrike);
      continue;
    }
    if (m.kind === 'grinner') {
      updateGrinner(state, m, dt, canStrike);
      continue;
    }
    if (m.mode === 'stunned') {
      // Harpooned: rolls, sinks and drifts, harmless until it shakes it off
      m.actionTimer -= dt;
      m.y = THREE_LERP(m.y, -0.85, Math.min(1, dt * 2));
      m.yaw += dt * 0.9 * Math.sin(m.actionTimer * 7);
      m.jawOpen = Math.max(0, m.jawOpen - dt * 0.4);
      if (m.actionTimer <= 0) {
        m.mode = 'returning';
        m.actionTimer = 1.5;
        m.strikeCooldown = state.map.strikeInterval * 0.8;
      }
      continue;
    }
    if (m.mode === 'patrol') {
      m.patrolPhase += m.patrolSpeed * waveSpeedBoost * dt;
      const targetX = m.homeX + Math.sin(m.patrolPhase) * m.patrolRadiusX;
      const targetZ = m.homeZ + Math.sin(m.patrolPhase * 2) * m.patrolRadiusZ;
      const dx = targetX - m.x;
      const dz = targetZ - m.z;
      if (Math.hypot(dx, dz) > 0.001) {
        m.yaw = Math.atan2(dx, dz);
      }
      m.x = targetX;
      m.z = targetZ;
      m.y = -0.22 + Math.sin(m.patrolPhase * 2.5) * 0.05;
      m.jawOpen = Math.max(0, m.jawOpen - dt * 3);

      if (canStrike) {
        m.strikeCooldown -= dt * waveSpeedBoost;
        if (m.strikeCooldown <= 0) {
          const victim = findStrikeVictim(state, m);
          if (victim) {
            m.mode = 'stalking';
            m.targetPlayerId = victim.id;
            m.strikeWindup = Math.max(0.75, state.map.strikeWindup / Math.sqrt(waveSpeedBoost));
            m.actionTimer = m.strikeWindup;
            m.strikeX = victim.x;
            m.strikeY = victim.y;
            m.strikeZ = victim.z;
            state.events.push({
              type: 'monster_warn',
              monsterId: m.id,
              playerId: victim.id,
              x: victim.x,
              y: victim.y,
              z: victim.z,
            });
          } else {
            m.strikeCooldown = 0.6;
          }
        }
      }
    } else if (m.mode === 'stalking') {
      m.actionTimer -= dt;
      const target = state.players.find((p) => p.id === m.targetPlayerId);
      if (!target || target.status !== 'alive' || !canStrike) {
        m.mode = 'returning';
        m.targetPlayerId = null;
        m.actionTimer = 0.8;
        m.strikeCooldown = 1.5;
        continue;
      }

      // Zone tracks the victim until it locks for the final beat
      if (m.actionTimer > STRIKE_LOCK_TIME && target.grounded && isStrikeableSlab(state, target.standingSlabId)) {
        m.strikeX = target.x;
        m.strikeY = target.y;
        m.strikeZ = target.z;
      }

      // Circle in just beside the strike zone, dorsal ridge breaking the surface
      const dx = m.strikeX - m.x;
      const dz = m.strikeZ - m.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.01) m.yaw = Math.atan2(dx, dz);
      if (dist > 1.6) {
        const step = Math.min(dist - 1.6, 11 * dt);
        m.x += (dx / dist) * step;
        m.z += (dz / dist) * step;
      }
      m.y = THREE_LERP(m.y, -0.04, Math.min(1, dt * 5));
      m.jawOpen = Math.min(0.45, m.jawOpen + dt * 0.8);

      if (m.actionTimer <= 0) {
        m.mode = 'lunging';
        m.actionTimer = 0.42;
        m.jawOpen = 1;
        resolveMonsterStrike(state, m);
      }
    } else if (m.mode === 'lunging') {
      m.actionTimer -= dt;
      const t = 1 - Math.max(0, m.actionTimer) / 0.42;
      // Breach arc over the strike zone
      m.x = THREE_LERP(m.x, m.strikeX, Math.min(1, dt * 9));
      m.z = THREE_LERP(m.z, m.strikeZ, Math.min(1, dt * 9));
      m.y = -0.1 + Math.sin(t * Math.PI) * 1.25;
      m.jawOpen = Math.max(0, 1 - t * 1.6);
      if (m.actionTimer <= 0) {
        m.mode = 'returning';
        m.targetPlayerId = null;
        m.actionTimer = 1.1;
        m.strikeCooldown = state.map.strikeInterval * (0.65 + hash01(state.tick + mi * 31) * 0.7);
      }
    } else if (m.mode === 'surging') {
      m.actionTimer -= dt;
      const target = state.players.find((p) => p.id === m.targetPlayerId);
      if (!target) {
        m.mode = 'returning';
        m.actionTimer = 0.8;
        continue;
      }

      const dx = target.x - m.x;
      const dz = target.z - m.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.05) {
        m.yaw = Math.atan2(dx, dz);
        const speed = Math.max(20, dist / Math.max(0.08, m.actionTimer - 0.18));
        const step = Math.min(dist, speed * dt);
        m.x += (dx / dist) * step;
        m.z += (dz / dist) * step;
      }
      m.y = THREE_LERP(m.y, 0.08, Math.min(1, dt * 14));
      m.jawOpen = Math.min(1, m.jawOpen + dt * 6);

      if (dist < 0.75 || m.actionTimer <= 0.22) {
        m.mode = 'chomping';
        m.actionTimer = 0.28;
        m.jawOpen = 0.05;
        state.events.push({
          type: 'chomp',
          monsterId: m.id,
          playerId: target.id,
          x: m.x,
          y: 0.1,
          z: m.z,
        });
      }
    } else if (m.mode === 'chomping') {
      m.actionTimer -= dt;
      m.y = THREE_LERP(m.y, -0.18, Math.min(1, dt * 5));
      m.jawOpen = Math.max(0, m.jawOpen - dt * 6);
      if (m.actionTimer <= 0) {
        m.mode = 'returning';
        m.targetPlayerId = null;
        m.actionTimer = 1.0;
      }
    } else if (m.mode === 'returning') {
      m.actionTimer -= dt;
      const targetX = m.homeX + Math.sin(m.patrolPhase) * m.patrolRadiusX;
      const targetZ = m.homeZ + Math.sin(m.patrolPhase * 2) * m.patrolRadiusZ;
      const dx = targetX - m.x;
      const dz = targetZ - m.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.1) {
        m.yaw = Math.atan2(dx, dz);
        const step = Math.min(dist, 9 * dt);
        m.x += (dx / dist) * step;
        m.z += (dz / dist) * step;
      }
      m.y = THREE_LERP(m.y, -0.22, Math.min(1, dt * 4));
      if (dist < 0.5 || m.actionTimer <= 0) {
        m.mode = 'patrol';
      }
    }
  }
}

/** Closest point on a slab's top edge to (x, z), plus that slab. */
function nearestSlabEdge(
  state: SimulationState,
  x: number,
  z: number,
  maxDist: number
): { id: string; x: number; y: number; z: number; d: number } | null {
  let best: { id: string; x: number; y: number; z: number; d: number } | null = null;
  for (let i = 0; i < state.slabs.length; i++) {
    const rt = state.slabs[i];
    const def = state.map.slabs[i];
    if (rt.sinkPhase === 'sunk' || rt.permanentlySunk || rt.y <= 0.08) continue;
    const hw = def.width * 0.5;
    const hd = def.depth * 0.5;
    let ex = clamp(x, rt.x - hw, rt.x + hw);
    let ez = clamp(z, rt.z - hd, rt.z + hd);
    if (ex > rt.x - hw && ex < rt.x + hw && ez > rt.z - hd && ez < rt.z + hd) {
      // Inside the footprint: push out to the closest side
      const dl = ex - (rt.x - hw);
      const dr = rt.x + hw - ex;
      const db = ez - (rt.z - hd);
      const df = rt.z + hd - ez;
      const mn = Math.min(dl, dr, db, df);
      if (mn === dl) ex = rt.x - hw;
      else if (mn === dr) ex = rt.x + hw;
      else if (mn === db) ez = rt.z - hd;
      else ez = rt.z + hd;
    }
    const d = Math.hypot(ex - x, ez - z);
    if (d < maxDist && (!best || d < best.d)) best = { id: rt.id, x: ex, y: rt.y, z: ez, d };
  }
  return best;
}

function pickSerpentTarget(state: SimulationState, salt: number): PlayerState | null {
  const alive = state.players.filter((p) => p.status === 'alive');
  if (alive.length === 0) return null;
  return alive[Math.floor(hash01(state.tick * 0.37 + salt) * alive.length) % alive.length];
}

function serpentGap(state: SimulationState, salt: number): number {
  const [lo, hi] = SERPENT_SURFACE_GAP;
  return lo + hash01(state.tick * salt) * (hi - lo);
}

/**
 * The Deep One. Shadows a player from far below and surfaces often, at random, beside
 * them: hauls itself up on a slab by its hands, stares (sometimes only its eyes break the
 * water), then slips back under. Harmless while it watches... unless you touch the water
 * near it, or throw a harpoon.
 */
function updateSerpent(state: SimulationState, m: MonsterState, dt: number, canAct: boolean): void {
  m.patrolPhase += dt;
  const target = state.players.find((p) => p.id === m.targetPlayerId) ?? null;

  if ((m.mode === 'rising' || m.mode === 'watching') && !canAct) {
    m.mode = 'sinking';
    m.actionTimer = SERPENT_SINK_TIME;
  }

  if (m.mode === 'lurking') {
    let t = target && target.status === 'alive' ? target : null;
    m.actionTimer -= dt;
    if (!t || m.actionTimer <= 0) {
      t = pickSerpentTarget(state, m.patrolPhase);
      m.targetPlayerId = t?.id ?? null;
      m.actionTimer = 6 + hash01(state.tick + 5.1) * 6;
    }
    // Drift beneath them, a little behind and to one side, in long lazy S-curves
    const gx = t ? t.x + Math.sin(m.patrolPhase * 0.31) * 5 : m.homeX + Math.sin(m.patrolPhase * 0.2) * 8;
    const gz = t ? t.z - 3 + Math.cos(m.patrolPhase * 0.23) * 4 : m.homeZ + Math.cos(m.patrolPhase * 0.17) * 10;
    const dx = gx - m.x;
    const dz = gz - m.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.2) {
      const speed = d > 30 ? 9 : d > 12 ? 5 : 2.6;
      const step = Math.min(d, speed * dt);
      m.x += (dx / d) * step;
      m.z += (dz / d) * step;
      turnToward(m, Math.atan2(dx, dz), dt * 1.2);
    }
    m.y = THREE_LERP(m.y, SERPENT_DEEP_Y + Math.sin(m.patrolPhase * 0.6) * 0.4, Math.min(1, dt * 1.5));
    m.jawOpen = Math.max(0, m.jawOpen - dt);

    if (canAct) {
      m.strikeCooldown -= dt;
      if (m.strikeCooldown <= 0 && t) {
        // Come up beside them, hands on the nearest slab edge
        const side = hash01(state.tick * 1.7) < 0.5 ? -1 : 1;
        const ang = t.yaw + side * (0.9 + hash01(state.tick * 2.3) * 1.3);
        const reach = 4.5 + hash01(state.tick * 3.1) * 3.5;
        let sx = t.x + Math.sin(ang) * reach;
        let sz = t.z + Math.cos(ang) * reach;
        const edge = nearestSlabEdge(state, sx, sz, 9);
        if (edge) {
          // Body sits in the water just off the edge, head over the slab
          let ox = sx - edge.x;
          let oz = sz - edge.z;
          let ol = Math.hypot(ox, oz);
          if (ol < 0.01) {
            ox = edge.x - t.x;
            oz = edge.z - t.z;
            ol = Math.hypot(ox, oz) || 1;
          }
          sx = edge.x + (ox / ol) * 2.2;
          sz = edge.z + (oz / ol) * 2.2;
          m.gripSlabId = edge.id;
          m.gripX = edge.x;
          m.gripY = edge.y;
          m.gripZ = edge.z;
        } else {
          m.gripSlabId = null;
          m.gripX = sx;
          m.gripZ = sz;
        }
        const half = state.map.lakeWidth * 0.5 - 1.5;
        m.strikeX = clamp(sx, -half, half);
        m.strikeZ = sz;
        m.strikeY = 0;
        m.rise = hash01(state.tick * 4.9) < 0.3 ? 0.35 : 1; // sometimes only the eyes come up
        m.mode = 'rising';
        m.actionTimer = SERPENT_RISE_TIME;
        state.events.push({ type: 'serpent_rise', monsterId: m.id, playerId: t.id, x: m.strikeX, y: 0, z: m.strikeZ });
      } else if (m.strikeCooldown <= 0) {
        m.strikeCooldown = 1;
      }
    }
    return;
  }

  if (m.mode === 'rising') {
    m.actionTimer -= dt;
    const k = 1 - Math.max(0, m.actionTimer) / SERPENT_RISE_TIME;
    m.x = THREE_LERP(m.x, m.strikeX, Math.min(1, dt * 3));
    m.z = THREE_LERP(m.z, m.strikeZ, Math.min(1, dt * 3));
    m.y = SERPENT_DEEP_Y * (1 - k * k * (3 - 2 * k));
    faceSerpent(m, target, dt, 2);
    shakeGripSlab(state, m, 0.03 * k);
    if (m.actionTimer <= 0) {
      m.mode = 'watching';
      m.y = 0;
      m.actionTimer = (m.rise ?? 1) < 0.5 ? 2 + hash01(state.tick) * 1.5 : 3 + hash01(state.tick) * 2.5;
    }
    return;
  }

  if (m.mode === 'watching') {
    m.actionTimer -= dt;
    // Sometimes its attention jerks to someone else close by
    if (hash01(state.tick * 0.91) < dt * 0.25) {
      let other: PlayerState | null = null;
      let od = 25;
      for (const p of state.players) {
        if (p.status !== 'alive' || p.id === m.targetPlayerId) continue;
        const d = Math.hypot(p.x - m.x, p.z - m.z);
        if (d < od) {
          od = d;
          other = p;
        }
      }
      if (other) m.targetPlayerId = other.id;
    }
    // Leans in, slowly, toward whoever it is watching
    if (target && target.status === 'alive') {
      const dx = target.x - m.x;
      const dz = target.z - m.z;
      const d = Math.hypot(dx, dz);
      const fromSpot = Math.hypot(m.x - m.strikeX, m.z - m.strikeZ);
      if (d > 2.5 && fromSpot < 1.6) {
        m.x += (dx / d) * 0.3 * dt;
        m.z += (dz / d) * 0.3 * dt;
      }
    }
    faceSerpent(m, target, dt, 4);
    if (m.gripSlabId) {
      const edge = nearestSlabEdge(state, m.gripX ?? m.x, m.gripZ ?? m.z, 3);
      if (edge && edge.id === m.gripSlabId) {
        m.gripX = edge.x;
        m.gripY = edge.y;
        m.gripZ = edge.z;
      } else {
        m.gripSlabId = null; // its slab sank or slid away
      }
    }
    shakeGripSlab(state, m, 0.035);
    m.jawOpen = Math.min(0.55, m.jawOpen + dt * 0.12);
    m.y = Math.sin(m.patrolPhase * 1.3) * 0.08;
    if (m.actionTimer <= 0) {
      m.mode = 'sinking';
      m.actionTimer = SERPENT_SINK_TIME;
      state.events.push({ type: 'serpent_sink', monsterId: m.id, x: m.x, y: 0, z: m.z });
    }
    return;
  }

  if (m.mode === 'sinking') {
    m.actionTimer -= dt;
    const k = 1 - Math.max(0, m.actionTimer) / SERPENT_SINK_TIME;
    // Backs away without breaking eye contact
    m.x -= Math.sin(m.yaw) * 0.9 * dt;
    m.z -= Math.cos(m.yaw) * 0.9 * dt;
    m.y = Math.min(m.y, SERPENT_DEEP_Y * k * k);
    m.jawOpen = Math.max(0, m.jawOpen - dt * 0.5);
    if (k > 0.5) m.gripSlabId = null;
    if (m.actionTimer <= 0) {
      m.mode = 'lurking';
      m.actionTimer = 0;
      m.gripSlabId = null;
      m.strikeCooldown = serpentGap(state, 6.7);
    }
    return;
  }

  if (m.mode === 'striking') {
    m.actionTimer -= dt;
    const k = Math.min(1, dt * 14);
    // Stop a neck-length short so the jaws, not the body, arrive on them
    const dx = m.strikeX - m.x;
    const dz = m.strikeZ - m.z;
    const d = Math.hypot(dx, dz);
    if (d > 2.2) {
      m.x += dx * k * (1 - 2.2 / d);
      m.z += dz * k * (1 - 2.2 / d);
    }
    if (d > 0.01) m.yaw = Math.atan2(dx, dz);
    m.y = THREE_LERP(m.y, Math.max(0, m.strikeY - 0.6), k);
    m.jawOpen = 1;
    if (target) holdPrey(target, m.strikeX, m.strikeY, m.strikeZ);
    if (m.actionTimer <= 0) {
      m.mode = 'devouring';
      m.actionTimer = SERPENT_DEVOUR_TIME;
      m.jawOpen = 0.1;
      state.events.push({
        type: 'serpent_kill',
        monsterId: m.id,
        playerId: m.targetPlayerId ?? undefined,
        x: m.strikeX,
        y: m.strikeY,
        z: m.strikeZ,
      });
    }
    return;
  }

  if (m.mode === 'devouring') {
    m.actionTimer -= dt;
    const k = 1 - Math.max(0, m.actionTimer) / SERPENT_DEVOUR_TIME;
    // Shakes them, then drags them down
    m.yaw += Math.sin(k * 40) * dt * 2.5 * (1 - k);
    const startY = Math.max(0, m.strikeY - 0.6);
    m.y = startY + (SERPENT_DEEP_Y - startY) * Math.max(0, (k - 0.25) / 0.75) ** 1.5;
    m.jawOpen = 0.05;
    if (target && target.status === 'catching') {
      holdPrey(target, m.x + Math.sin(m.yaw) * 2.2, m.y + 0.5, m.z + Math.cos(m.yaw) * 2.2);
    }
    if (m.actionTimer <= 0) {
      m.mode = 'lurking';
      m.targetPlayerId = null;
      m.actionTimer = 0;
      m.strikeCooldown = serpentGap(state, 8.3);
    }
  }
}

// --- Tall men ------------------------------------------------------------------

function nearestSwimmer(state: SimulationState, m: MonsterState): PlayerState | null {
  let best: PlayerState | null = null;
  let bestD = TALLMAN_SENSE_RANGE;
  for (const p of state.players) {
    if (p.status !== 'alive' || !p.swimming) continue;
    const d = Math.hypot(p.x - m.x, p.z - m.z);
    if (d < bestD) {
      bestD = d;
      best = p;
    }
  }
  return best;
}

function pickTallManWander(state: SimulationState, m: MonsterState): void {
  const halfW = state.map.lakeWidth * 0.5 - 8;
  const z0 = Math.max(10, state.map.courseLength * 0.08);
  const z1 = state.map.courseLength * 0.92;
  // Shadow a living player (each tall man favours a different one), so help is never far away
  const alive = state.players.filter((p) => p.status === 'alive');
  for (let i = 0; i < 6; i++) {
    const salt = state.tick * 0.0137 + m.patrolPhase * 7.31 + i * 3.17;
    if (alive.length > 0) {
      const p = alive[Math.floor(hash01(salt + 5.3) * alive.length)];
      const a = hash01(salt) * Math.PI * 2;
      const r = TALLMAN_STALK_DIST[0] + hash01(salt + 11.7) * (TALLMAN_STALK_DIST[1] - TALLMAN_STALK_DIST[0]);
      // Lean the circle ahead of them, into the lake they still have to cross
      m.homeX = clamp(p.x + Math.cos(a) * r, -halfW, halfW);
      m.homeZ = clamp(p.z + Math.abs(Math.sin(a)) * r * 0.9 + 6, z0, z1);
    } else {
      m.homeX = (hash01(salt) * 2 - 1) * halfW;
      m.homeZ = z0 + hash01(salt + 11.7) * (z1 - z0);
    }
    if (Math.hypot(m.homeX - m.x, m.homeZ - m.z) > 12) break;
  }
}

/** Walks (or rushes) toward a point; m.patrolSpeed holds the current speed. Returns the remaining distance. */
function stepTallMan(m: MonsterState, tx: number, tz: number, maxSpeed: number, turnRate: number, dt: number): number {
  const dx = tx - m.x;
  const dz = tz - m.z;
  const d = Math.hypot(dx, dz);
  const want = Math.atan2(dx, dz);
  let off = want - m.yaw;
  while (off > Math.PI) off -= Math.PI * 2;
  while (off < -Math.PI) off += Math.PI * 2;
  const step = turnRate * dt;
  m.yaw += Math.max(-step, Math.min(step, off));
  // Slow right down while turning hard; giants don't sidestep
  const facing = Math.max(0.12, Math.cos(Math.min(Math.abs(off), Math.PI / 2)));
  const target = d > 0.5 ? maxSpeed * facing : 0;
  m.patrolSpeed += (target - m.patrolSpeed) * Math.min(1, TALLMAN_ACCEL * dt);
  if (d > 0.01) {
    const mv = Math.min(d, m.patrolSpeed * dt);
    m.x += (dx / d) * mv;
    m.z += (dz / d) * mv;
  }
  return d;
}

function tallManGrab(state: SimulationState, m: MonsterState, prey: PlayerState): void {
  m.mode = 'grabbing';
  m.actionTimer = TALLMAN_GRAB_TIME;
  m.targetPlayerId = prey.id;
  m.strikeX = prey.x;
  m.strikeY = prey.y;
  m.strikeZ = prey.z;
  m.yaw = Math.atan2(prey.x - m.x, prey.z - m.z);
  m.patrolSpeed = 0;

  prey.status = 'catching';
  prey.swimming = false;
  prey.catchTimer = TALLMAN_GRAB_TIME + TALLMAN_HOLD_TIME;
  prey.health = 0;
  prey.grounded = false;
  prey.standingSlabId = null;
  prey.vx = 0;
  prey.vy = 0;
  prey.vz = 0;
  prey.deaths += 1;
  state.events.push({ type: 'tallman_grab', monsterId: m.id, playerId: prey.id, x: prey.x, y: 0, z: prey.z });
}

function updateTallMan(state: SimulationState, m: MonsterState, dt: number, canAct: boolean): void {
  m.y = 0;
  // Bait in the water nearby: nothing smells better. Wade over and stay there while it lasts.
  if (canAct && state.baits.length && (m.mode === 'patrol' || m.mode === 'hunting' || m.mode === 'staring')) {
    let bait: { x: number; z: number } | null = null;
    let bestD = BAIT_RADIUS;
    for (const b of state.baits) {
      const d = Math.hypot(b.x - m.x, b.z - m.z);
      if (d < bestD) {
        bestD = d;
        bait = b;
      }
    }
    if (bait) {
      m.mode = 'patrol';
      m.targetPlayerId = null;
      m.actionTimer = 0;
      stepTallMan(m, bait.x, bait.z, bestD > 6 ? TALLMAN_WALK_SPEED * 3 : 0.5, TALLMAN_TURN_HUNT, dt);
      return;
    }
  }
  const prey = m.targetPlayerId ? state.players.find((p) => p.id === m.targetPlayerId) ?? null : null;

  // Anyone in the water within sight? Drop everything and go.
  if (canAct && (m.mode === 'patrol' || m.mode === 'staring' || m.mode === 'hunting')) {
    const swimmer = nearestSwimmer(state, m);
    if (swimmer && !(m.mode === 'hunting' && swimmer.id === m.targetPlayerId)) {
      // While already hunting someone still in the water, only switch to someone clearly closer
      const keep =
        m.mode === 'hunting' &&
        prey !== null &&
        prey.status === 'alive' &&
        !!prey.swimming &&
        Math.hypot(prey.x - m.x, prey.z - m.z) < Math.hypot(swimmer.x - m.x, swimmer.z - m.z) + 6;
      if (!keep) {
        state.events.push({ type: 'tallman_hunt', monsterId: m.id, playerId: swimmer.id, x: m.x, y: 0, z: m.z });
        m.mode = 'hunting';
        m.targetPlayerId = swimmer.id;
      }
    }
  }

  switch (m.mode) {
    case 'hunting': {
      const target = m.targetPlayerId ? state.players.find((p) => p.id === m.targetPlayerId) : undefined;
      if (!target || target.status !== 'alive' || !target.swimming || !canAct) {
        // Got away onto land (or someone else got them): stand there and stare
        m.mode = 'staring';
        m.actionTimer = TALLMAN_STARE_TIME;
        if (target) {
          m.strikeX = target.x;
          m.strikeZ = target.z;
        }
        break;
      }
      m.strikeX = target.x;
      m.strikeZ = target.z;
      const close = Math.hypot(target.x - m.x, target.z - m.z) < TALLMAN_LUNGE_RANGE;
      const d = stepTallMan(m, target.x, target.z, close ? TALLMAN_LUNGE_SPEED : TALLMAN_RUSH_SPEED, TALLMAN_TURN_HUNT, dt);
      if (d <= TALLMAN_REACH) tallManGrab(state, m, target);
      break;
    }
    case 'grabbing': {
      m.actionTimer -= dt;
      m.patrolSpeed = 0;
      const k = 1 - Math.max(0, m.actionTimer) / TALLMAN_GRAB_TIME;
      if (prey && prey.status === 'catching') holdPrey(prey, m.strikeX, -0.6 + k * 1.2, m.strikeZ);
      if (m.actionTimer <= 0) {
        m.mode = 'devouring';
        m.actionTimer = TALLMAN_HOLD_TIME;
      }
      break;
    }
    case 'devouring': {
      m.actionTimer -= dt;
      const k = 1 - Math.max(0, m.actionTimer) / TALLMAN_HOLD_TIME;
      const e = k * k * (3 - 2 * k);
      // Lifted up in front of his face
      const reach = THREE_LERP(Math.hypot(m.strikeX - m.x, m.strikeZ - m.z), TALLMAN_HEIGHT * 0.08, e);
      const hx = m.x + Math.sin(m.yaw) * reach;
      const hz = m.z + Math.cos(m.yaw) * reach;
      // Up to his mouth (~88% of his height, minus what is under the water)
      const hy = THREE_LERP(0.6, TALLMAN_HEIGHT * (0.88 - TALLMAN_SUBMERGE), Math.min(1, e * 1.6));
      if (prey && prey.status === 'catching') holdPrey(prey, hx, hy, hz);
      if (m.actionTimer <= 0) {
        state.events.push({ type: 'tallman_kill', monsterId: m.id, playerId: prey?.id, x: hx, y: hy, z: hz });
        m.mode = 'staring';
        m.actionTimer = TALLMAN_STARE_TIME * 0.6;
        m.targetPlayerId = null;
      }
      break;
    }
    case 'stunned': {
      m.actionTimer -= dt;
      m.patrolSpeed = Math.max(0, m.patrolSpeed - dt * 6);
      if (m.actionTimer <= 0) {
        m.mode = 'patrol';
        m.actionTimer = 0;
        pickTallManWander(state, m);
      }
      break;
    }
    case 'staring': {
      m.actionTimer -= dt;
      m.patrolSpeed = Math.max(0, m.patrolSpeed - dt * 4);
      turnToward(m, Math.atan2(m.strikeX - m.x, m.strikeZ - m.z), dt * 2);
      if (m.actionTimer <= 0) {
        m.mode = 'patrol';
        m.actionTimer = 0;
        m.targetPlayerId = null;
        pickTallManWander(state, m);
      }
      break;
    }
    default: {
      // Wandering: wade to a spot, stand a while, pick another
      m.mode = 'patrol';
      if (m.actionTimer > 0) {
        m.actionTimer -= dt;
        m.patrolSpeed = Math.max(0, m.patrolSpeed - dt * 2);
        if (m.actionTimer <= 0) pickTallManWander(state, m);
        break;
      }
      // Long strides to catch up when the players have moved on; slow wading when near
      const far = Math.hypot(m.homeX - m.x, m.homeZ - m.z) > 35;
      const d = stepTallMan(m, m.homeX, m.homeZ, far ? TALLMAN_WALK_SPEED * 2.8 : TALLMAN_WALK_SPEED, TALLMAN_TURN_WANDER * (far ? 1.6 : 1), dt);
      if (d < 2) m.actionTimer = 1.5 + hash01(state.tick * 0.031 + m.patrolPhase) * 2.5;
      break;
    }
  }

  // Stay in the lake
  const halfW = state.map.lakeWidth * 0.5 - 4;
  m.x = clamp(m.x, -halfW, halfW);
  m.z = clamp(m.z, 4, state.map.courseLength - 4);
}

// --- Grinners -------------------------------------------------------------------

function overSlab(state: SimulationState, x: number, z: number, margin: number): boolean {
  for (let i = 0; i < state.slabs.length; i++) {
    const rt = state.slabs[i];
    if (rt.sinkPhase === 'sunk' || rt.y <= 0.08) continue;
    const def = state.map.slabs[i];
    if (Math.abs(x - rt.x) <= def.width * 0.5 + margin && Math.abs(z - rt.z) <= def.depth * 0.5 + margin) return true;
  }
  return false;
}

/** Which living player this grinner shadows: a different one from the other grinner when it can. */
function pickGrinnerQuarry(state: SimulationState, m: MonsterState): PlayerState | null {
  const alive = state.players.filter((p) => p.status === 'alive');
  if (alive.length === 0) return null;
  const taken = new Set(
    state.monsters.filter((o) => o !== m && o.kind === 'grinner' && o.mode === 'lurking' && o.targetPlayerId).map((o) => o.targetPlayerId)
  );
  const free = alive.filter((p) => !taken.has(p.id));
  const pool = free.length > 0 ? free : alive;
  return pool[Math.floor(hash01(state.tick * 0.0071 + m.patrolPhase * 3.7) * pool.length) % pool.length];
}

/** A spot in open water near its quarry, on the side of the lake still ahead of them. */
function pickGrinnerSpot(state: SimulationState, m: MonsterState, p: PlayerState): void {
  const halfW = state.map.lakeWidth * 0.5 - 2;
  const z0 = 4;
  const z1 = state.map.courseLength - 4;
  for (let i = 0; i < 8; i++) {
    const salt = state.tick * 0.0191 + m.patrolPhase * 5.13 + i * 2.71;
    const a = hash01(salt) * Math.PI * 2;
    const r = GRINNER_FOLLOW_DIST[0] + hash01(salt + 7.7) * (GRINNER_FOLLOW_DIST[1] - GRINNER_FOLLOW_DIST[0]);
    const x = clamp(p.x + Math.cos(a) * r, -halfW, halfW);
    const z = clamp(p.z + Math.sin(a) * r * 0.8 + 2, z0, z1);
    m.homeX = x;
    m.homeZ = z;
    if (!overSlab(state, x, z, 3)) return;
  }
}

/** Same stepping as the tall men, with the grinner's own (much quicker) acceleration. */
function stepGrinner(m: MonsterState, tx: number, tz: number, maxSpeed: number, accel: number, turn: number, dt: number): number {
  const dx = tx - m.x;
  const dz = tz - m.z;
  const d = Math.hypot(dx, dz);
  if (d > 0.05) {
    let off = Math.atan2(dx, dz) - m.yaw;
    while (off > Math.PI) off -= Math.PI * 2;
    while (off < -Math.PI) off += Math.PI * 2;
    const step = turn * dt;
    m.yaw += Math.max(-step, Math.min(step, off));
  }
  const target = d > 1 ? maxSpeed * Math.min(1, d / 8) : 0;
  m.patrolSpeed += (target - m.patrolSpeed) * Math.min(1, accel * dt);
  if (d > 0.01) {
    const mv = Math.min(d, m.patrolSpeed * dt);
    m.x += (dx / d) * mv;
    m.z += (dz / d) * mv;
  }
  return d;
}

function grinnerGrab(state: SimulationState, m: MonsterState, prey: PlayerState): void {
  m.mode = 'grabbing';
  m.actionTimer = GRINNER_GRAB_TIME;
  m.targetPlayerId = prey.id;
  m.strikeX = prey.x;
  m.strikeY = prey.y;
  m.strikeZ = prey.z;
  m.yaw = Math.atan2(prey.x - m.x, prey.z - m.z);
  m.patrolSpeed = 0;

  prey.status = 'catching';
  prey.swimming = false;
  prey.catchTimer = GRINNER_GRAB_TIME + GRINNER_HOLD_TIME;
  prey.health = 0;
  prey.grounded = false;
  prey.standingSlabId = null;
  prey.vx = 0;
  prey.vy = 0;
  prey.vz = 0;
  prey.deaths += 1;
  state.events.push({ type: 'grinner_grab', monsterId: m.id, playerId: prey.id, x: prey.x, y: 0, z: prey.z });
}

/**
 * A grinner. Squats on the lake floor with only its head out, waddling after the player it has chosen.
 * Whoever touches the water, it stands up (waist deep) and runs them down; on land you are
 * safe, and once its prey gets out it stares a moment and sinks back down.
 * MonsterState.rise: 0 = squatting with the water at its neck, 1 = standing, waist deep.
 */
function updateGrinner(state: SimulationState, m: MonsterState, dt: number, canAct: boolean): void {
  const riseRate = dt / GRINNER_RISE_TIME;
  const standing = m.mode === 'hunting' || m.mode === 'grabbing' || m.mode === 'devouring' || m.mode === 'staring';
  m.rise = clamp((m.rise ?? 0) + (standing ? riseRate : -riseRate), 0, 1);
  m.y = GRINNER_FLOOR_Y;

  // Anyone in the water: up and after them (it keeps its prey unless someone is much closer)
  if (canAct && (m.mode === 'lurking' || m.mode === 'staring' || m.mode === 'sinking' || m.mode === 'hunting')) {
    const swimmer = nearestSwimmer(state, m);
    if (swimmer && !(m.mode === 'hunting' && swimmer.id === m.targetPlayerId)) {
      const cur = m.mode === 'hunting' && m.targetPlayerId ? state.players.find((p) => p.id === m.targetPlayerId) : undefined;
      const keep =
        !!cur && cur.status === 'alive' && !!cur.swimming &&
        Math.hypot(cur.x - m.x, cur.z - m.z) < Math.hypot(swimmer.x - m.x, swimmer.z - m.z) + 4;
      if (!keep) {
        state.events.push({ type: 'grinner_hunt', monsterId: m.id, playerId: swimmer.id, x: m.x, y: 0, z: m.z });
        m.mode = 'hunting';
        m.targetPlayerId = swimmer.id;
      }
    }
  }

  const prey = m.targetPlayerId ? state.players.find((p) => p.id === m.targetPlayerId) ?? null : null;

  switch (m.mode) {
    case 'hunting': {
      if (!prey || prey.status !== 'alive' || !prey.swimming || !canAct) {
        m.mode = 'staring';
        m.actionTimer = GRINNER_STARE_TIME;
        if (prey) {
          m.strikeX = prey.x;
          m.strikeZ = prey.z;
        }
        break;
      }
      m.strikeX = prey.x;
      m.strikeZ = prey.z;
      // Springs up out of the squat already running: full speed at once
      const d = stepGrinner(m, prey.x, prey.z, GRINNER_RUSH_SPEED, GRINNER_RUSH_ACCEL, GRINNER_RUSH_TURN, dt);
      if (d <= GRINNER_REACH) grinnerGrab(state, m, prey);
      break;
    }
    case 'grabbing': {
      m.actionTimer -= dt;
      m.patrolSpeed = 0;
      const k = 1 - Math.max(0, m.actionTimer) / GRINNER_GRAB_TIME;
      if (prey && prey.status === 'catching') holdPrey(prey, m.strikeX, SWIM_Y + k * 0.4, m.strikeZ);
      if (m.actionTimer <= 0) {
        m.mode = 'devouring';
        m.actionTimer = GRINNER_HOLD_TIME;
      }
      break;
    }
    case 'devouring': {
      m.actionTimer -= dt;
      const k = 1 - Math.max(0, m.actionTimer) / GRINNER_HOLD_TIME;
      const e = k * k * (3 - 2 * k);
      // Pulled in to its chest, then up to the mouth
      const reach = THREE_LERP(Math.hypot(m.strikeX - m.x, m.strikeZ - m.z), GRINNER_HEIGHT * 0.08, e);
      const hx = m.x + Math.sin(m.yaw) * reach;
      const hz = m.z + Math.cos(m.yaw) * reach;
      // Up to its mouth (~86% of its height, standing on the lake floor)
      const hy = THREE_LERP(SWIM_Y + 0.4, m.y + GRINNER_SCALE * 1.99, Math.min(1, e * 1.6));
      if (prey && prey.status === 'catching') holdPrey(prey, hx, hy, hz);
      if (m.actionTimer <= 0) {
        state.events.push({ type: 'grinner_kill', monsterId: m.id, playerId: prey?.id, x: hx, y: hy, z: hz });
        m.mode = 'staring';
        m.actionTimer = GRINNER_STARE_TIME;
        m.targetPlayerId = null;
      }
      break;
    }
    case 'staring': {
      m.actionTimer -= dt;
      m.patrolSpeed = Math.max(0, m.patrolSpeed - dt * 12);
      turnToward(m, Math.atan2(m.strikeX - m.x, m.strikeZ - m.z), dt * 4);
      if (m.actionTimer <= 0) {
        m.mode = 'sinking';
        m.targetPlayerId = null;
      }
      break;
    }
    case 'stunned': {
      // Harpooned: knocked back under, thrashing, for a while
      m.actionTimer -= dt;
      m.patrolSpeed = Math.max(0, m.patrolSpeed - dt * 10);
      if (m.actionTimer <= 0) {
        m.mode = 'lurking';
        m.targetPlayerId = null;
        m.actionTimer = 0;
      }
      break;
    }
    default: {
      // 'sinking' turns into 'lurking' once only the face is left above the water
      if (m.mode === 'sinking') {
        m.patrolSpeed = Math.max(0, m.patrolSpeed - dt * 12);
        if (m.rise > 0) break;
      }
      m.mode = 'lurking';
      let quarry = m.targetPlayerId ? state.players.find((p) => p.id === m.targetPlayerId) ?? null : null;
      m.strikeCooldown -= dt;
      if (!quarry || quarry.status !== 'alive' || m.strikeCooldown <= 0) {
        quarry = pickGrinnerQuarry(state, m);
        m.targetPlayerId = quarry?.id ?? null;
        m.strikeCooldown = GRINNER_FOLLOW_SWAP * (0.7 + 0.6 * hash01(state.tick * 0.013 + m.patrolPhase));
        m.actionTimer = 0;
      }
      if (!quarry) {
        m.patrolSpeed = Math.max(0, m.patrolSpeed - dt * 4);
        break;
      }
      // Pick a new spot when its quarry has moved off, or now and then
      m.actionTimer -= dt;
      const spotToQuarry = Math.hypot(m.homeX - quarry.x, m.homeZ - quarry.z);
      if (m.actionTimer <= 0 || spotToQuarry > GRINNER_FOLLOW_DIST[1] + 8 || spotToQuarry < GRINNER_FOLLOW_DIST[0] - 6) {
        pickGrinnerSpot(state, m, quarry);
        m.actionTimer = 3 + hash01(state.tick * 0.029 + m.patrolPhase) * 3;
      }
      const d = Math.hypot(m.homeX - m.x, m.homeZ - m.z);
      // A slow creep toward its spot (it never hurries until someone is in the water); always watching them
      if (d > 1.2) {
        stepGrinner(m, m.homeX, m.homeZ, GRINNER_LURK_SPEED, GRINNER_LURK_ACCEL, GRINNER_TURN, dt);
      } else {
        m.patrolSpeed = Math.max(0, m.patrolSpeed - dt * 6);
        turnToward(m, Math.atan2(quarry.x - m.x, quarry.z - m.z), dt * 3);
      }
      break;
    }
  }

  // It never leaves the water
  const halfW = state.map.lakeWidth * 0.5 - 4;
  m.x = clamp(m.x, -halfW, halfW);
  m.z = clamp(m.z, 4, state.map.courseLength - 4);
}

function turnToward(m: MonsterState, yaw: number, k: number): void {
  let dy = yaw - m.yaw;
  while (dy > Math.PI) dy -= Math.PI * 2;
  while (dy < -Math.PI) dy += Math.PI * 2;
  m.yaw += dy * Math.min(1, k);
}

function holdPrey(p: PlayerState, x: number, y: number, z: number): void {
  p.x = x;
  p.y = y;
  p.z = z;
  p.vx = 0;
  p.vy = 0;
  p.vz = 0;
}

function faceSerpent(m: MonsterState, target: PlayerState | null, dt: number, rate: number): void {
  if (!target) return;
  turnToward(m, Math.atan2(target.x - m.x, target.z - m.z), dt * rate);
}

/** The slab it hauls itself up on shudders under its weight. */
function shakeGripSlab(state: SimulationState, m: MonsterState, amount: number): void {
  if (!m.gripSlabId) return;
  const rt = state.slabs.find((s) => s.id === m.gripSlabId);
  if (!rt || rt.sinkPhase !== 'idle') return;
  const dx = (m.gripX ?? rt.x) - rt.x;
  const dz = (m.gripZ ?? rt.z) - rt.z;
  const l = Math.hypot(dx, dz) || 1;
  // Tip toward the hands, with a nervous tremor
  const tremor = Math.sin(m.patrolPhase * 31) * 0.25 + 0.75;
  rt.tiltX = (dz / l) * amount * tremor;
  rt.tiltZ = (-dx / l) * amount * tremor;
}

function evaluateMatchState(state: SimulationState, dt: number): void {
  const finishedPlayers = state.players.filter((p) => p.status === 'finished');
  const activePlayers = state.players.filter(
    (p) => p.status === 'alive' || p.status === 'catching' || p.status === 'respawning'
  );
  const alivePlayers = state.players.filter((p) => p.status === 'alive');

  // Races don't stop when the first runner crosses: they run until every human is done
  // (finished, eliminated, or gone), so everyone gets to finish. Bots never hold a match open.
  if (state.mode === 'race_survival' || state.mode === 'respawn_rush') {
    const humans = state.players.filter((p) => !p.isBot);
    const stillRacing = (humans.length > 0 ? humans : state.players).filter(
      (p) => p.status === 'alive' || p.status === 'catching' || p.status === 'respawning'
    );
    if (stillRacing.length === 0) {
      const allCrossed = finishedPlayers.length === state.players.length;
      finalizeMatch(
        state,
        allCrossed
          ? 'Everyone crossed the lake!'
          : finishedPlayers.length > 0
            ? 'Every explorer is done!'
            : 'The lake monsters claimed every contestant!'
      );
      return;
    }
    if (state.timeLeft <= 0) {
      finalizeMatch(state, 'Time expired!');
      return;
    }
    const bossZ = bossZAt(state);
    if (bossZ !== null && bossZ > state.map.courseLength + 2) {
      finalizeMatch(state, 'The leviathan swept the lake!');
      return;
    }
  } else if (state.mode === 'last_survivor') {
    if (state.players.length > 1 && activePlayers.length <= 1) {
      const last = alivePlayers[0] ?? activePlayers[0];
      finalizeMatch(
        state,
        last ? `${last.name} is the Last Survivor!` : 'Everyone was claimed by the lake!'
      );
      return;
    }
    if (state.players.length === 1 && activePlayers.length === 0) {
      finalizeMatch(state, 'Claimed by the lake monsters!');
      return;
    }
    if (state.timeLeft <= 0) {
      finalizeMatch(state, 'Survived the monster storm!');
      return;
    }
  } else if (state.mode === 'coop') {
    if (finishedPlayers.length === state.players.length) {
      state.coopSuccess = true;
      finalizeMatch(state, 'Full Squad Crossed Safely!');
      return;
    }
    if (state.timeLeft <= 0) {
      const required = Math.ceil(state.players.length / 2);
      state.coopSuccess = finishedPlayers.length >= required;
      finalizeMatch(
        state,
        state.coopSuccess
          ? `Squad escaped (${finishedPlayers.length}/${state.players.length} crossed)!`
          : `Squad fell short (${finishedPlayers.length}/${state.players.length} crossed).`
      );
      return;
    }
  }
}

function finalizeMatch(state: SimulationState, reason: string): void {
  state.phase = 'ended';
  state.endReason = reason;
  const rankings = computeRankings(state);
  if (state.mode === 'coop') {
    const required = Math.ceil(state.players.length / 2);
    const finishedCount = state.players.filter((p) => p.status === 'finished').length;
    state.coopSuccess = finishedCount >= required;
    state.winnerId = rankings[0]?.id ?? null;
  } else {
    state.winnerId = rankings[0]?.id ?? null;
  }
}

export function computeRankings(state: SimulationState): PlayerRanking[] {
  const sorted = [...state.players].sort((a, b) => {
    if (state.mode === 'last_survivor') {
      const aAlive = a.status === 'alive' ? 1 : 0;
      const bAlive = b.status === 'alive' ? 1 : 0;
      if (aAlive !== bAlive) return bAlive - aAlive;
      if (Math.abs(a.survivalTime - b.survivalTime) > 0.01) {
        return b.survivalTime - a.survivalTime;
      }
      return b.maxProgressZ - a.maxProgressZ;
    }

    // Finished players first, fastest first; a photo finish (< 0.5 s) goes to the better hunter
    const aFin = a.finishTime !== null;
    const bFin = b.finishTime !== null;
    if (aFin && bFin) {
      const gap = a.finishTime! - b.finishTime!;
      if (Math.abs(gap) < 0.5 && a.bounty !== b.bounty) return b.bounty - a.bounty;
      return gap;
    }
    if (aFin !== bFin) return aFin ? -1 : 1;

    // Alive ahead of eliminated
    const aActive = a.status !== 'eliminated' ? 1 : 0;
    const bActive = b.status !== 'eliminated' ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;

    // Then more relics, then further across
    const relicGap = relicCount(b) - relicCount(a);
    if (relicGap !== 0) return relicGap;

    // Then furthest crossing progress
    if (Math.abs(a.maxProgressZ - b.maxProgressZ) > 0.05) {
      return b.maxProgressZ - a.maxProgressZ;
    }
    return a.deaths - b.deaths;
  });

  return sorted.map((p, idx) => ({
    id: p.id,
    name: p.name,
    color: p.color,
    isBot: p.isBot,
    rank: idx + 1,
    status: p.status,
    finishTime: p.finishTime,
    progressPct: Math.round(clamp(p.maxProgressZ / state.map.courseLength, 0, 1) * 100),
    survivalTime: p.survivalTime,
    deaths: p.deaths,
    shovesLanded: p.shovesLanded,
    relics: relicCount(p),
    bounty: p.bounty,
  }));
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function THREE_LERP(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}
