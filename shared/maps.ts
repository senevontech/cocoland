import type { MapDefinition, MapId, MapTheme, SlabDefinition, SlabStyle } from './types.js';

export class SeededRng {
  private state: number;

  constructor(seed: number) {
    this.state = (seed >>> 0) || 1;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + (max - min) * this.next();
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }
}

// --- Slab builder helpers -------------------------------------------------

function solid(id: string, x: number, z: number, width: number, depth: number, y = 0.7): SlabDefinition {
  return { id, type: 'solid', x, y, z, width, height: 0.95, depth, style: 'stone' };
}

function pillar(id: string, x: number, z: number, width: number, depth: number, y = 0.82): SlabDefinition {
  return { id, type: 'solid', x, y, z, width, height: 1.0, depth, style: 'ruin' };
}

function sinker(id: string, x: number, z: number, width: number, depth: number, y = 0.7): SlabDefinition {
  return { id, type: 'sinking', x, y, z, width, height: 0.85, depth, style: 'ruin' };
}

function raft(
  id: string,
  x: number,
  z: number,
  width: number,
  depth: number,
  moveAxis: 'x' | 'z',
  moveRange: number,
  moveSpeed: number,
  movePhase = 0
): SlabDefinition {
  return { id, type: 'moving', x, y: 0.5, z, width, height: 0.65, depth, moveAxis, moveRange, moveSpeed, movePhase, style: 'wood' };
}

/**
 * Tide stone: bobs vertically and periodically dips BELOW the waterline.
 * Standing on it while submerged drops you straight into monster territory.
 */
function tide(id: string, x: number, z: number, width: number, depth: number, moveSpeed: number, movePhase = 0): SlabDefinition {
  return {
    id,
    type: 'moving',
    x,
    y: 0.38,
    z,
    width,
    height: 2.2, // tall column so it never looks like it's floating at high tide
    depth,
    moveAxis: 'y',
    moveRange: 2.0, // vertical offset = sin * range * 0.4 => +-0.8m
    moveSpeed,
    movePhase,
    style: 'tide',
  };
}

function checkpoint(id: string, x: number, z: number, width: number, depth: number, index: number): SlabDefinition {
  return { id, type: 'checkpoint', x, y: 0.65, z, width, height: 1.1, depth, checkpointIndex: index, style: 'sandbar' };
}

// --- Course composer ------------------------------------------------------
//
// Long courses are built as a sequence of seeded "acts" separated by
// checkpoints. Each act ramps difficulty: smaller footholds, longer gaps,
// faster rafts and more crumbling / diving pieces. Generation is fully
// deterministic so server, clients and the Godot port all agree.

type PieceKind = 'solid' | 'pillar' | 'sinker' | 'raftX' | 'raftZ' | 'tide' | 'vent';

interface ActSpec {
  rows: number;
  weights: Record<PieceKind, number>;
  /** Slab width range (X) */
  width: [number, number];
  /** Edge-to-edge gap from the previous row (Z) — keep max <= 4.25 */
  gap: [number, number];
  raftSpeed: [number, number];
  tideSpeed: [number, number];
  ventPeriod: [number, number];
  twoLaneChance: number;
}

/** Maps piece kinds to slab styles for a map's look (and surface physics). */
interface Skin {
  solid: SlabStyle;
  pillar: SlabStyle;
  sinker: SlabStyle;
  raft: SlabStyle;
  tide: SlabStyle;
  checkpoint: SlabStyle;
  vents: boolean;
}

const SKIN_LAKE: Skin = { solid: 'stone', pillar: 'ruin', sinker: 'ruin', raft: 'wood', tide: 'tide', checkpoint: 'sandbar', vents: false };
const SKIN_RUINS: Skin = { ...SKIN_LAKE, solid: 'ruin' };
const SKIN_VOLCANIC: Skin = { solid: 'stone', pillar: 'stone', sinker: 'ruin', raft: 'stone', tide: 'tide', checkpoint: 'sandbar', vents: true };
const SKIN_FROZEN: Skin = { solid: 'ice', pillar: 'stone', sinker: 'ice', raft: 'ice', tide: 'tide', checkpoint: 'sandbar', vents: false };
const SKIN_POOL: Skin = { solid: 'tile', pillar: 'tile', sinker: 'tile', raft: 'float', tide: 'tide', checkpoint: 'tile', vents: false };

type Bias = Partial<Record<PieceKind, number>>;
const RAPIDS_BIAS: Bias = { raftX: 1.6, raftZ: 1.5, solid: 0.6 };

/**
 * Difficulty ramp. `level` 1 (warm-up) .. 5 (gauntlet); `tier` shifts the
 * whole map harder; `bias` multiplies piece weights for a map's flavour.
 */
function rampAct(level: number, tier = 0, bias: Bias = {}, rows = 9): ActSpec {
  const L = level;
  const w: Record<PieceKind, number> = {
    solid: Math.max(0.6, 3.4 - 0.6 * L),
    pillar: 1.8,
    sinker: 1.8 + 0.4 * L + 0.3 * tier,
    raftX: 1.6 + 0.3 * L,
    raftZ: 0.5 + 0.2 * L,
    tide: 0.9 + 0.4 * L + 0.3 * tier,
    vent: 1.4 + 0.25 * L,
  };
  for (const k of Object.keys(bias) as PieceKind[]) w[k] *= bias[k]!;
  return {
    rows,
    weights: w,
    width: [2.35 - 0.1 * L, 2.95 - 0.12 * L],
    gap: [Math.min(3.85, 3.2 + 0.1 * L + 0.05 * tier), Math.min(4.25, 3.8 + 0.1 * L)],
    raftSpeed: [1.05 + 0.1 * L, 1.4 + 0.1 * L],
    tideSpeed: [0.9 + 0.1 * L, 1.2 + 0.1 * L],
    ventPeriod: [5.4 - 0.3 * L, 6.6 - 0.3 * L],
    twoLaneChance: 0.3,
  };
}

function pickKind(rng: SeededRng, weights: Record<PieceKind, number>, allowed: (k: PieceKind) => boolean): PieceKind {
  const kinds = (Object.keys(weights) as PieceKind[]).filter((k) => allowed(k) && weights[k] > 0);
  let total = 0;
  for (const k of kinds) total += weights[k];
  let r = rng.next() * total;
  for (const k of kinds) {
    r -= weights[k];
    if (r <= 0) return k;
  }
  return kinds[kinds.length - 1] ?? 'solid';
}

function buildPiece(
  kind: PieceKind,
  id: string,
  x: number,
  z: number,
  width: number,
  depth: number,
  laneIdx: number,
  act: ActSpec,
  skin: Skin,
  rng: SeededRng
): SlabDefinition {
  let slab: SlabDefinition;
  switch (kind) {
    case 'raftX':
    case 'raftZ': {
      const axis = kind === 'raftX' ? 'x' : 'z';
      const speed = rng.range(act.raftSpeed[0], act.raftSpeed[1]);
      // Keep peak raft speed (range * speed) humane: <= ~5.6 m/s
      const range = Math.min(axis === 'x' ? rng.range(2.4, 3.6) : rng.range(1.0, 1.4), 5.6 / speed);
      slab = raft(id, x, z, width + 0.3, depth, axis, range, speed, laneIdx * Math.PI + rng.range(0, 1.2));
      slab.style = skin.raft;
      if (skin.raft === 'stone' || skin.raft === 'ice') slab.y = 0.55;
      break;
    }
    case 'sinker':
      slab = sinker(id, x, z, width, depth, rng.range(0.64, 0.78));
      slab.style = skin.sinker;
      break;
    case 'tide':
      slab = tide(id, x, z, width, depth, rng.range(act.tideSpeed[0], act.tideSpeed[1]), rng.range(0, Math.PI * 2));
      slab.style = skin.tide;
      break;
    case 'vent': {
      slab = solid(id, x, z, width + 0.2, depth, rng.range(0.68, 0.8));
      slab.style = 'vent';
      const period = rng.range(act.ventPeriod[0], act.ventPeriod[1]);
      slab.ventPeriod = Math.round(period * 100) / 100;
      slab.ventPhase = Math.round(rng.range(0, period) * 100) / 100;
      break;
    }
    case 'pillar':
      slab = pillar(id, x, z, width - 0.3, depth - 0.2, rng.range(0.78, 0.95));
      slab.style = skin.pillar;
      break;
    default:
      slab = solid(id, x, z, width, depth, rng.range(0.62, 0.82));
      slab.style = skin.solid;
  }
  return slab;
}

// --- Square archipelago -----------------------------------------------------
//
// Every lake is a SIZE x SIZE square. The start shore runs along the whole
// south edge (z = 0) and the finish shore along the whole north edge
// (z = SIZE). Several independent routes wander north across the square;
// each one ramps difficulty act by act and has its own checkpoint island at
// every act boundary, so players pick a line and can switch where routes
// pass close. Fully deterministic (server, clients and the Godot port agree).

export const LAKE_SIZE = 200;
const ACTS = 6;

export interface ArchipelagoSpec {
  prefix: string;
  seed: number;
  skin: Skin;
  /** Difficulty level per act (length ACTS), see rampAct */
  levels: number[];
  tier: number;
  bias?: Bias;
  routes?: number;
  size?: number;
}

/** Route character: steady / harder-but-direct / gentler-but-winding. */
const ROUTE_TIER = [0, 0.8, -0.5];
const ROUTE_WANDER = [2.2, 1.4, 3.0];

export function buildArchipelago(spec: ArchipelagoSpec): { slabs: SlabDefinition[]; size: number } {
  const size = spec.size ?? LAKE_SIZE;
  const routes = spec.routes ?? 6;
  const halfW = size * 0.5;
  const finishLip = size - 2.2;
  const actLen = (finishLip - 2.2) / ACTS;
  const spread = halfW - 16;
  const xLimit = halfW - 8;
  const slabs: SlabDefinition[] = [];

  for (let r = 0; r < routes; r++) {
    const rng = new SeededRng(spec.seed + r * 7919);
    const lane = -spread + (2 * spread * (r + 0.5)) / routes + rng.range(-4, 4);
    const routeTier = spec.tier + ROUTE_TIER[r % 3];
    const wander = ROUTE_WANDER[r % 3];
    let x = lane;
    let back = 2.2;
    let cp = 1;
    let row = 0;

    const pushRow = (z: number, depth: number, act: ActSpec, allowSide: boolean) => {
      const id = `${spec.prefix}-r${r}-${row}`;
      const width = rng.range(act.width[0], act.width[1]);
      // Main slab is never a tide stone / vent: every row stays crossable
      const mainKind = pickKind(rng, act.weights, (k) => k !== 'tide' && k !== 'vent');
      const main = buildPiece(mainKind, `${id}-m`, x, z + rng.range(-0.12, 0.12), width, depth, 0, act, spec.skin, rng);
      slabs.push(main);
      let rowBack = main.z + main.depth * 0.5;
      if (allowSide && rng.next() < 0.45) {
        const side = rng.next() < 0.5 ? -1 : 1;
        const sx = Math.max(-xLimit, Math.min(xLimit, x + side * rng.range(5.4, 6.2)));
        const sKind = pickKind(rng, act.weights, (k) => k !== 'vent' || spec.skin.vents);
        const alt = buildPiece(sKind, `${id}-s`, sx, z + rng.range(-0.12, 0.12), rng.range(act.width[0], act.width[1]), depth, 1, act, spec.skin, rng);
        slabs.push(alt);
        rowBack = Math.max(rowBack, alt.z + alt.depth * 0.5);
      }
      row++;
      return rowBack;
    };

    while (finishLip - back > 8.0) {
      const actIdx = Math.min(ACTS - 1, Math.floor((back - 2.2) / actLen));
      if (actIdx >= cp && cp < ACTS) {
        const depth = rng.range(3.6, 4.0);
        const z = back + rng.range(3.4, 3.8) + depth * 0.5;
        x = Math.max(-xLimit, Math.min(xLimit, x + rng.range(-1, 1)));
        const c = checkpoint(`${spec.prefix}-r${r}-cp${cp}`, x, z, rng.range(5.6, 7.0), depth, cp);
        c.style = spec.skin.checkpoint;
        slabs.push(c);
        cp++;
        back = z + depth * 0.5;
        continue;
      }
      const act = rampAct(spec.levels[actIdx], routeTier, spec.bias ?? {}, 1);
      const depth = rng.range(2.3, 2.7);
      const z = back + rng.range(act.gap[0], act.gap[1]) + depth * 0.5;
      x += rng.range(-wander, wander) + (lane - x) * 0.25;
      x = Math.max(-xLimit, Math.min(xLimit, x));
      back = pushRow(z, depth, act, true);
    }

    // Close the last gap to the finish shore with a single stepping stone
    const remaining = finishLip - back;
    if (remaining > 4.2) {
      const act = rampAct(spec.levels[ACTS - 1], routeTier, spec.bias ?? {}, 1);
      const depth = 2.4;
      pushRow(back + remaining * 0.5, depth, act, false);
    }
  }

  return { slabs, size };
}

function archipelagoMap(
  base: Omit<MapDefinition, 'lakeWidth' | 'courseLength' | 'slabs' | 'monsterCount' | 'startShoreDepth' | 'finishShoreDepth' | 'shoreHeight'>,
  spec: ArchipelagoSpec,
  monsterDensity = 7
): MapDefinition {
  const { slabs, size } = buildArchipelago(spec);
  const lakeSlabs = slabs.filter((s) => s.type !== 'checkpoint').length;
  return {
    ...base,
    lakeWidth: size,
    courseLength: size,
    startShoreDepth: 10,
    finishShoreDepth: 10,
    shoreHeight: 0.58,
    slabs,
    monsterCount: Math.max(8, Math.round(lakeSlabs / monsterDensity)),
  };
}

// --- Maps -----------------------------------------------------------------------

function createEmeraldLagoon(): MapDefinition {
  return archipelagoMap(
    {
      id: 'emerald_lagoon',
      name: 'Emerald Lagoon',
      description: 'A wide sunlit lagoon of mossy stones, drifting rafts and tide stones. Many routes, one finish.',
      seed: 101,
      strikeInterval: 7.5,
      strikeWindup: 1.25,
      theme: 'tropical',
    },
    { prefix: 'el', seed: 1101, skin: SKIN_LAKE, levels: [1, 1.5, 2, 2.5, 3, 3.5], tier: 0 },
    7.5
  );
}

function createSunkenRuins(): MapDefinition {
  return archipelagoMap(
    {
      id: 'sunken_ruins',
      name: 'Sunken Ruins',
      description: 'Ancient temple pillars, crumbling flagstones and tide stones that vanish under the surface.',
      seed: 202,
      strikeInterval: 6.0,
      strikeWindup: 1.1,
      theme: 'ruins',
    },
    { prefix: 'sr', seed: 2202, skin: SKIN_RUINS, levels: [1.5, 2, 2.5, 3, 3.5, 4], tier: 1 }
  );
}

function createMonsterRapids(): MapDefinition {
  return archipelagoMap(
    {
      id: 'monster_rapids',
      name: 'Monster Rapids',
      description: 'High-speed ferries, plunging tide stones and relentless leviathans that hunt you on every slab.',
      seed: 303,
      strikeInterval: 4.6,
      strikeWindup: 0.95,
      theme: 'rapids',
    },
    { prefix: 'mr', seed: 3303, skin: SKIN_LAKE, levels: [2, 2.5, 3, 3.5, 4, 4.5], tier: 2, bias: RAPIDS_BIAS },
    6
  );
}

function createStormReach(): MapDefinition {
  return archipelagoMap(
    {
      id: 'storm_reach',
      name: 'Storm Reach',
      description: 'A black-sky crossing lashed by gale-force gusts. Watch the wind warning or get blown off your slab.',
      seed: 404,
      strikeInterval: 6.0,
      strikeWindup: 1.1,
      theme: 'storm',
      gust: { period: 10.5, strength: 10.5, duration: 1.5, warning: 1.7 },
    },
    { prefix: 'st', seed: 4401, skin: SKIN_LAKE, levels: [1, 2, 2, 3, 4, 5], tier: 1, bias: { raftX: 1.25 } }
  );
}

function createMagmaCaldera(): MapDefinition {
  return archipelagoMap(
    {
      id: 'magma_caldera',
      name: 'Magma Caldera',
      description: 'Basalt islands over a molten lake. Vents erupt on a rhythm and hurl you skyward: ride them or get thrown into the lava.',
      seed: 505,
      strikeInterval: 5.4,
      strikeWindup: 1.05,
      theme: 'volcanic',
    },
    { prefix: 'mc', seed: 5501, skin: SKIN_VOLCANIC, levels: [1, 2, 3, 3, 4, 5], tier: 2, bias: { tide: 0.6, raftZ: 0.7 } }
  );
}

function createFrostbiteFjord(): MapDefinition {
  return archipelagoMap(
    {
      id: 'frostbite_fjord',
      name: 'Frostbite Fjord',
      description: 'Glassy ice floes with zero grip and thin ice that cracks under you. Momentum is your enemy.',
      seed: 606,
      strikeInterval: 6.4,
      strikeWindup: 1.15,
      theme: 'frozen',
    },
    // Slippery footing is hard enough: fewer tide stones, more floes & thin ice
    { prefix: 'ff', seed: 6601, skin: SKIN_FROZEN, levels: [1, 2, 2, 3, 4, 4], tier: 1, bias: { tide: 0.45, sinker: 1.2, solid: 1.3 } },
    7.5
  );
}

export function createPoolrooms(): MapDefinition {
  return archipelagoMap(
    {
      id: 'poolrooms',
      name: 'The Poolrooms',
      description: 'An endless flooded backroom of humming lights and wet tile. Something swims beneath the still water.',
      seed: 707,
      strikeInterval: 5.6,
      strikeWindup: 1.05,
      theme: 'poolrooms',
      ceilingY: 9.5,
    },
    { prefix: 'pr', seed: 7701, skin: SKIN_POOL, levels: [2, 2, 3, 4, 4, 5], tier: 2, bias: { raftZ: 1.4, tide: 1.15 } },
    6.5
  );
}

/** Deterministic procedural archipelago: random route count and difficulty ramp per seed. */
export function createProceduralMap(seed = 4040): MapDefinition {
  const rng = new SeededRng(seed);
  const levels: number[] = [];
  for (let a = 0; a < ACTS; a++) levels.push(Math.min(5, 1 + a * 0.8 + rng.range(-0.3, 0.5)));
  const routes = rng.int(5, 7);
  const tier = rng.int(0, 2);
  const bias: Bias = { raftX: rng.range(0.7, 1.4), tide: rng.range(0.7, 1.4), sinker: rng.range(0.8, 1.3) };
  return archipelagoMap(
    {
      id: 'procedural',
      name: `Wild Archipelago #${seed % 1000}`,
      description: 'Procedurally charted archipelago with randomized routes, rafts, tide stones, pillars and sinking ruins.',
      seed,
      strikeInterval: 6.0,
      strikeWindup: 1.1,
      theme: (['tropical', 'ruins', 'rapids'] as MapTheme[])[seed % 3],
    },
    { prefix: 'proc', seed: seed * 7 + 1, skin: SKIN_LAKE, levels, tier, bias, routes }
  );
}

export function getMapDefinition(mapId: MapId, seed?: number): MapDefinition {
  switch (mapId) {
    case 'sunken_ruins':
      return createSunkenRuins();
    case 'monster_rapids':
      return createMonsterRapids();
    case 'storm_reach':
      return createStormReach();
    case 'magma_caldera':
      return createMagmaCaldera();
    case 'frostbite_fjord':
      return createFrostbiteFjord();
    case 'poolrooms':
      return createPoolrooms();
    case 'procedural':
      return createProceduralMap(seed ?? 4040);
    case 'emerald_lagoon':
    default:
      return createEmeraldLagoon();
  }
}

export const ALL_MAP_IDS: MapId[] = [
  'emerald_lagoon',
  'sunken_ruins',
  'monster_rapids',
  'storm_reach',
  'magma_caldera',
  'frostbite_fjord',
  'poolrooms',
  'procedural',
];

export const MAP_SUMMARIES: Array<{ id: MapId; name: string; difficulty: string; description: string }> = [
  { id: 'emerald_lagoon', name: 'Emerald Lagoon', difficulty: 'Challenging', description: 'A wide sunlit lagoon of mossy stones, rafts and tide stones. Pick your route.' },
  { id: 'sunken_ruins', name: 'Sunken Ruins', difficulty: 'Expert', description: 'Narrow pillars, crumbling flagstones and vanishing tide stones.' },
  { id: 'monster_rapids', name: 'Monster Rapids', difficulty: 'Brutal', description: 'Racing ferries, tiny footholds and leviathans that strike constantly.' },
  { id: 'storm_reach', name: 'Storm Reach', difficulty: 'Expert', description: 'Gale-force gusts shove you sideways. Brace when the wind warning flashes.' },
  { id: 'magma_caldera', name: 'Magma Caldera', difficulty: 'Brutal', description: 'Erupting vents launch you into the air over a lake of lava.' },
  { id: 'frostbite_fjord', name: 'Frostbite Fjord', difficulty: 'Expert', description: 'Zero-grip ice floes and thin ice that cracks beneath you.' },
  { id: 'poolrooms', name: 'The Poolrooms', difficulty: 'Nightmare', description: 'A flooded backroom of wet tile and flickering lights. Something swims below.' },
  { id: 'procedural', name: 'Wild Archipelago', difficulty: 'Random', description: 'A freshly generated, punishing archipelago every match.' },
];
