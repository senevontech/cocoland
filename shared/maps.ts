import type { CurrentDefinition, MapDefinition, MapId, MapTheme, RelicDefinition, SlabDefinition, SlabStyle, TideConfig, WhirlpoolDefinition } from './types.js';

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

// --- Objectives & lake events ------------------------------------------------
//
// Added on top of every archipelago, all deterministic from the map seed:
//  - whirlpools: a stretch of one route spins around a whirlpool beside it
//  - relic bridges: stepping stones between two neighbouring routes with a relic island halfway
//  - currents: bands of fast water that push swimmers and jumpers sideways
//  - tidal waves (see TideConfig)

export const RELIC_COUNT = 5;
const WHIRLPOOLS = 2;
const WHIRL_RADIUS = 7.5;

/** Main slab of each route, by route index (`${prefix}-r${n}-${row}-m`). */
function routeMains(slabs: SlabDefinition[]): Map<number, SlabDefinition[]> {
  const routes = new Map<number, SlabDefinition[]>();
  for (const s of slabs) {
    const m = /-r(\d+)-\d+-m$/.exec(s.id);
    if (!m) continue;
    const r = Number(m[1]);
    if (!routes.has(r)) routes.set(r, []);
    routes.get(r)!.push(s);
  }
  return routes;
}

/** Footing that stays put: plain stones, crumbling stones and checkpoint islands */
const isStaticFooting = (s: SlabDefinition) => s.type !== 'moving' && !s.moveAxis && s.style !== 'vent';

function nearestByZ(list: SlabDefinition[], z: number, ok: (s: SlabDefinition) => boolean): SlabDefinition | null {
  let best: SlabDefinition | null = null;
  for (const s of list) if (ok(s) && (!best || Math.abs(s.z - z) < Math.abs(best.z - z))) best = s;
  return best;
}

function addWhirlpools(slabs: SlabDefinition[], size: number, seed: number): WhirlpoolDefinition[] {
  const rng = new SeededRng(seed + 777);
  const routes = routeMains(slabs);
  const ids = [...routes.keys()].sort((a, b) => a - b);
  const out: WhirlpoolDefinition[] = [];
  // only plain footing joins the carousel; rafts, tide stones, vents and checkpoints keep their own rules
  const joins = (s: SlabDefinition) => s.type !== 'checkpoint' && s.type !== 'moving' && s.style !== 'vent';
  for (let w = 0; w < WHIRLPOOLS && ids.length; w++) {
    // try a few spots until one has a ring of slabs to spin
    for (let attempt = 0; attempt < 24; attempt++) {
      const route = routes.get(ids[Math.floor(rng.next() * ids.length)])!;
      const z = size * (w === 0 ? 0.4 : 0.7) + rng.range(-8, 8);
      const anchor = nearestByZ(route, z, joins);
      if (!anchor) continue;
      const side = rng.next() < 0.5 ? -1 : 1;
      const cx = anchor.x + side * 3.5;
      const cz = anchor.z;
      const ring = slabs.filter((s) => joins(s) && Math.hypot(s.x - cx, s.z - cz) <= WHIRL_RADIUS);
      if (ring.length < 2) continue;
      const spin = (rng.next() < 0.5 ? -1 : 1) * rng.range(0.26, 0.36);
      for (const s of ring) {
        const dx = s.x - cx;
        const dz = s.z - cz;
        s.type = 'moving';
        s.moveAxis = 'orbit';
        s.orbitX = cx;
        s.orbitZ = cz;
        s.moveRange = Math.round(Math.hypot(dx, dz) * 1000) / 1000;
        s.moveSpeed = spin;
        s.movePhase = Math.atan2(dz, dx);
      }
      out.push({ x: cx, z: cz, radius: WHIRL_RADIUS, spin });
      break;
    }
  }
  return out;
}

/** Stepping-stone bridges between neighbouring routes, each with a relic island halfway. */
function addRelicBridges(slabs: SlabDefinition[], size: number, prefix: string, seed: number, skin: Skin): RelicDefinition[] {
  const rng = new SeededRng(seed + 4242);
  const routes = routeMains(slabs);
  const ids = [...routes.keys()].sort((a, b) => a - b);
  if (ids.length < 2) return [];
  const gaps = ids.length - 1;
  const order = Array.from({ length: gaps }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = Math.floor(rng.next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const relics: RelicDefinition[] = [];
  // a slab already standing right where a stone would go serves as that step
  const covered = (x: number, z: number) => slabs.some((s) => s.type !== 'moving' && Math.abs(s.x - x) < 1.2 && Math.abs(s.z - z) < 1.4);

  for (let k = 0; k < RELIC_COUNT; k++) {
    const g = order[k % gaps];
    const zTarget = size * (0.17 + 0.15 * k) + rng.range(-4, 4);
    const a = nearestByZ(routes.get(ids[g])!, zTarget, isStaticFooting);
    // the far end lines up with the near one, so the bridge runs straight across
    const b = a && nearestByZ(routes.get(ids[g + 1])!, a.z, isStaticFooting);
    if (!a || !b) continue;
    const [left, right] = a.x < b.x ? [a, b] : [b, a];
    const x0 = left.x + left.width * 0.5;
    const x1 = right.x - right.width * 0.5;
    if (x1 - x0 < 10) continue;

    const isleW = 4.6;
    const midX = (x0 + x1) * 0.5;
    const midZ = (left.z + right.z) * 0.5;
    const isle: SlabDefinition = {
      id: `${prefix}-br${k}-isle`,
      type: 'solid',
      x: midX,
      y: 0.85,
      z: midZ,
      width: isleW,
      height: 1.15,
      depth: isleW,
      style: skin.checkpoint,
    };
    const stones: SlabDefinition[] = [];
    const stoneW = 2.3;
    const maxGap = 3.2;
    const span = (from: number, to: number, zFrom: number, zTo: number, part: string) => {
      // space stones along the real (possibly diagonal) line between the two edges
      const dxs = to - from;
      const dzs = zTo - zFrom;
      const len = Math.hypot(dxs, dzs);
      const n = Math.max(0, Math.ceil((len - maxGap) / (stoneW + maxGap)));
      const gap = (len - n * stoneW) / (n + 1);
      for (let i = 0; i < n; i++) {
        const f = (gap * (i + 1) + stoneW * (i + 0.5)) / len;
        const cx = from + dxs * f;
        const cz = zFrom + dzs * f + rng.range(-0.2, 0.2);
        if (covered(cx, cz)) continue;
        // later bridges crumble: every other stone sinks under you
        const crumbly = k >= 2 && i % 2 === 1;
        const st: SlabDefinition = crumbly
          ? sinker(`${prefix}-br${k}-${part}${i}`, cx, cz, stoneW, 2.3, 0.7)
          : solid(`${prefix}-br${k}-${part}${i}`, cx, cz, stoneW, 2.3, rng.range(0.66, 0.8));
        st.style = crumbly ? skin.sinker : skin.solid;
        stones.push(st);
      }
    };
    span(x0, midX - isleW * 0.5, left.z, midZ, 'a');
    span(midX + isleW * 0.5, x1, midZ, right.z, 'b');
    slabs.push(isle, ...stones);
    relics.push({ id: `relic-${k}`, x: midX, y: isle.y + 1.05, z: midZ, slabId: isle.id });
  }
  return relics;
}

function makeCurrents(size: number, seed: number): CurrentDefinition[] {
  const rng = new SeededRng(seed + 991);
  return [0.3, 0.56].map((f) => ({
    z: Math.round(size * f + rng.range(-5, 5)),
    halfDepth: 5,
    speed: (rng.next() < 0.5 ? -1 : 1) * rng.range(2.6, 3.4),
  }));
}

const DEFAULT_TIDE: TideConfig = { period: 55, warning: 4.5, speed: 26, grace: 28 };

function archipelagoMap(
  base: Omit<MapDefinition, 'lakeWidth' | 'courseLength' | 'slabs' | 'monsterCount' | 'startShoreDepth' | 'finishShoreDepth' | 'shoreHeight'>,
  spec: ArchipelagoSpec,
  monsterDensity = 7
): MapDefinition {
  const { slabs, size } = buildArchipelago(spec);
  const lakeSlabs = slabs.filter((s) => s.type !== 'checkpoint').length;
  const whirlpools = addWhirlpools(slabs, size, spec.seed);
  const relics = addRelicBridges(slabs, size, spec.prefix, spec.seed, spec.skin);
  return {
    ...base,
    lakeWidth: size,
    courseLength: size,
    startShoreDepth: 10,
    finishShoreDepth: 10,
    shoreHeight: 0.58,
    slabs,
    monsterCount: Math.max(8, Math.round(lakeSlabs / monsterDensity)),
    relics,
    whirlpools,
    currents: makeCurrents(size, spec.seed),
    tide: DEFAULT_TIDE,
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

/**
 * Coco Atoll: the modelled map. A jungle-walled lagoon (client/public/models/coco-atoll.glb) crossed on the
 * modelled island kit (islands.glb): grassy and mossy islets, basalt columns, cracked sandstone that sinks,
 * barnacled tide columns, bamboo rafts and sandy palm keys for checkpoints. Routes come from the same
 * deterministic archipelago builder as every other lake, so the gameplay rules are unchanged.
 */
export function createCocoAtoll(): MapDefinition {
  return archipelagoMap(
    {
      id: 'coco_atoll',
      name: 'Coco Atoll',
      description: 'A jungle-walled lagoon under a smoking volcano. Hop islets, rafts and crumbling sandstone from beach to beach.',
      seed: 808,
      strikeInterval: 6.4,
      strikeWindup: 1.15,
      theme: 'atoll',
    },
    { prefix: 'ca', seed: 8801, skin: SKIN_LAKE, levels: [1, 1.5, 2, 3, 3.5, 4], tier: 1 },
    7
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
    case 'coco_atoll':
      return createCocoAtoll();
    case 'procedural':
      return createProceduralMap(seed ?? 4040);
    case 'emerald_lagoon':
    default:
      return createEmeraldLagoon();
  }
}

/** The maps players can pick: the modelled Coco Atoll and the Poolrooms. The older generated lakes stay in
 * getMapDefinition (old rooms and tests still resolve them) but are no longer offered. */
export const ALL_MAP_IDS: MapId[] = ['coco_atoll', 'poolrooms'];

export const MAP_SUMMARIES: Array<{ id: MapId; name: string; difficulty: string; description: string }> = [
  { id: 'coco_atoll', name: 'Coco Atoll', difficulty: 'Challenging', description: 'A jungle-walled lagoon of islets, rafts and crumbling sandstone under a volcano.' },
  { id: 'poolrooms', name: 'The Poolrooms', difficulty: 'Nightmare', description: 'A flooded backroom of wet tile and flickering lights. Something swims below.' },
];
